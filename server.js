require('dotenv').config();

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { Telegraf, Markup } = require('telegraf');
const { Pool } = require('pg');
const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
// Logic parse YouTube DÙNG CHUNG với client (public/shared/youtube.js) — chỉ sửa ở đó.
const { getYouTubeVideoId } = require('./public/shared/youtube.js');
const TienLenRules = require('./public/shared/tienlen-rules.js');

const app = express();
const server = http.createServer(app);

// Render nằm sau reverse proxy: bắt buộc để req.ip / express-rate-limit
// nhìn thấy IP thật của user thay vì IP của proxy.
app.set('trust proxy', 1);

// CORS: chỉ cho phép Mini App của bạn nối Socket.IO (trước đây: mọi origin).
// WEBAPP_URL phải trùng với domain load Mini App, ví dụ
// https://gems-music-game.onrender.com
// Socket.IO chạy cùng origin với Mini App nên không cần khóa cứng một URL
// duy nhất. Render/Telegram có thể gửi Origin khác nhau (đặc biệt khi đổi
// domain, preview hoặc thêm/bớt dấu /). Cho phép đúng các origin tin cậy.
const allowedOrigins = new Set([
  process.env.WEBAPP_URL || 'https://gems-music-game.onrender.com',
  'https://gems-music-game.onrender.com'
].filter(Boolean).map(url => String(url).replace(/\/$/, '')));

const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(String(origin).replace(/\/$/, ''))) {
        return callback(null, true);
      }
      console.warn(`🚫 Socket.IO CORS blocked origin: ${origin}`);
      return callback(new Error('Socket.IO CORS origin not allowed'));
    },
    methods: ['GET', 'POST']
  }
});

// Cau hinh SSL cho PostgreSQL (cap nhat 2025):
// - Render BAT BUOC SSL cho ca DB noi bo (*.internal) lan ngoai (*.render.com).
// - Chung chi cua Render la self-signed, khong nam trong trust store cua Node,
//   nen phai rejectUnauthorized: false (van ma hoa TLS, chi bo buoc verify CA).
//   Neu khong se bi loi DEPTH_ZERO_SELF_SIGNED_CERT khi khoi dong.
// - Co the bat lai verify bang DATABASE_SSL_REJECT_UNAUTHORIZED=true.
function getSslConfig(connectionString) {
  if (!connectionString) return false;
  // Neu chuoi ket noi co sslmode=disable thi khong dung SSL
  if (/sslmode=disable/i.test(connectionString)) return false;
  return {
    rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true'
  };
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: getSslConfig(process.env.DATABASE_URL)
});
async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS songs (
    id SERIAL PRIMARY KEY,
    url TEXT NOT NULL,
    title TEXT,
    user_name TEXT NOT NULL,
    telegram_id TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )
  `);

  await pool.query(`
  ALTER TABLE songs
  ADD COLUMN IF NOT EXISTS title TEXT
`);

  // Cột video_id (đã extract + validate) để chống race-condition khi
  // submit trùng bài: duy nhất ở mức DB thay vì check SELECT trước INSERT.
  await pool.query(`
    ALTER TABLE songs
    ADD COLUMN IF NOT EXISTS video_id TEXT
  `);

  // Backfill video_id cho các dòng cũ + xóa bài trùng (giữ bản cũ nhất).
  {
    const rows = await pool.query('SELECT id, url, video_id FROM songs');
    const seen = new Map();
    for (const row of rows.rows) {
      const videoId = row.video_id || getYouTubeVideoId(row.url);
      if (!videoId) continue;
      if (seen.has(videoId)) {
        await pool.query('DELETE FROM songs WHERE id = $1', [row.id]);
      } else {
        seen.set(videoId, row.id);
        if (!row.video_id) {
          await pool.query('UPDATE songs SET video_id = $1 WHERE id = $2', [videoId, row.id]);
        }
      }
    }
  }

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_songs_video_id
    ON songs (video_id)
  `);


  // Blacklist v1: lưu riêng các bài đã bị chặn để không làm thay đổi
  // cấu trúc/ý nghĩa của bảng songs hiện tại. video_id là định danh duy nhất
  // của bài YouTube, nên một bài chỉ xuất hiện một lần trong blacklist.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS blocked_songs (
      id SERIAL PRIMARY KEY,
      video_id TEXT NOT NULL,
      url TEXT NOT NULL,
      title TEXT,
      user_name TEXT,
      telegram_id TEXT,
      blocked_reason TEXT NOT NULL CHECK (blocked_reason IN ('manual_delete', 'health_zero')),
      blocked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_blocked_songs_video_id
    ON blocked_songs (video_id)
  `);

  // Step 8B: Database Foundation cho hệ thống quản lý Admin.
  // Chỉ tạo schema, chưa thay đổi isAdmin() và chưa chuyển ADMIN_IDS sang DB.
  // users là registry Telegram user; admin_users lưu role owner/admin.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      telegram_id TEXT PRIMARY KEY,
      username TEXT,
      first_name TEXT,
      last_name TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      last_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Theme System Phase 3C: lựa chọn giao diện cá nhân, tách biệt khỏi users.
  // Không có FK để tránh phụ thuộc thứ tự đăng ký/ghi nhận Telegram user.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_theme_preferences (
      telegram_id TEXT PRIMARY KEY,
      theme_id TEXT NOT NULL CHECK (
        theme_id IN (
          'default',
          'cyber',
          'christmas',
          'christmas_victorian',
          'tet_vietnam',
          'neon-glass',
          'sport_arena',
          'retro_cassette'
        )
      ),
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

   // Community Chat Avatar Phase 1A: lưu thông tin avatar Telegram.
  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS avatar_file_id TEXT
  `);

  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS avatar_key TEXT
  `);

  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS avatar_updated_at TIMESTAMP
  `);

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_avatar_key
    ON users (avatar_key)
    WHERE avatar_key IS NOT NULL
  `);

  // Community Chat Avatar Phase 1A.1
  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS avatar_checked_at TIMESTAMP
  `);

  // Community Chat Avatar Phase 1A.2
  // Nhận diện ảnh Telegram và kiểm soát chu kỳ đồng bộ 24 giờ.
  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS avatar_file_unique_id TEXT
  `);

  // Community Chat Avatar Phase 1A.3: khóa tạm (claim) chống đồng bộ avatar trùng lặp đa thiết bị.
  await pool.query(`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS avatar_sync_claimed_at TIMESTAMP,
    ADD COLUMN IF NOT EXISTS avatar_sync_claim_token TEXT
  `);

  // Theme Foundation: mở rộng CHECK constraint để hỗ trợ Tết Cổ Truyền Hoàng Kim.
  // Drop/add theo tên constraint mặc định của PostgreSQL để migration chạy lặp an toàn.
  await pool.query(`
    ALTER TABLE user_theme_preferences
    DROP CONSTRAINT IF EXISTS user_theme_preferences_theme_id_check;

    ALTER TABLE user_theme_preferences
    ADD CONSTRAINT user_theme_preferences_theme_id_check
    CHECK (
      theme_id IN (
        'default',
        'cyber',
        'christmas',
        'christmas_victorian',
        'tet_vietnam',
        'neon-glass',
        'sport_arena',
        'retro_cassette'
      )
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_users (
      telegram_id TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK (role IN ('owner', 'admin')),
      granted_by TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_admin_users_role
    ON admin_users (role)
  `);

  // Step 8H: Audit log cho các thay đổi quyền Admin.
  // Log là append-only về mặt ứng dụng: không có API sửa/xóa log.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_audit_logs (
      id BIGSERIAL PRIMARY KEY,
      actor_telegram_id TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('grant_admin', 'revoke_admin')),
      target_telegram_id TEXT,
      details JSONB,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created_at
    ON admin_audit_logs (created_at DESC)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_target
    ON admin_audit_logs (target_telegram_id)
  `);

  // My Playlist Phase 1: registry người dùng đã kích hoạt My Playlist.
  // Tách độc lập khỏi admin_users để revoke quyền Admin không làm mất quyền
  // sử dụng hoặc dữ liệu playlist cá nhân.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS my_playlist_users (
      telegram_id TEXT PRIMARY KEY,
      registered_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      last_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      is_locked BOOLEAN NOT NULL DEFAULT FALSE
    )
  `);

  // Phase 4D: thêm trạng thái khóa cho bảng đã tồn tại từ các phase trước.
  await pool.query(`
    ALTER TABLE my_playlist_users
    ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS playlists (
      id SERIAL PRIMARY KEY,
      telegram_id TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_playlists_telegram_id
    ON playlists (telegram_id)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS playlist_songs (
      id SERIAL PRIMARY KEY,
      playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
      youtube_video_id TEXT NOT NULL,
      youtube_url TEXT NOT NULL,
      title TEXT,
      thumbnail_url TEXT,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT uq_playlist_song_video UNIQUE (playlist_id, youtube_video_id)
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_playlist_songs_playlist_position
    ON playlist_songs (playlist_id, position, id)
  `);

  // Community Chat Phase 2: một phòng chat chung, lưu lịch sử trong PostgreSQL.
  // expires_at được tính từ thời điểm gửi; API không trả về tin đã hết hạn.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS community_chat_messages (
      id BIGSERIAL PRIMARY KEY,
      telegram_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at TIMESTAMPTZ NOT NULL
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_community_chat_messages_expiry
    ON community_chat_messages (expires_at)
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_community_chat_messages_created
    ON community_chat_messages (created_at, id)
  `);

  // Community Chat interaction foundation: immutable reply snapshot, edit state,
  // shared emphasis state, and private per-account read tracking.
  await pool.query(`ALTER TABLE community_chat_messages
    ADD COLUMN IF NOT EXISTS reply_to_message_id BIGINT,
    ADD COLUMN IF NOT EXISTS reply_to_sender_name TEXT,
    ADD COLUMN IF NOT EXISTS reply_to_message TEXT,
    ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS is_emphasized BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS image_secure_url TEXT,
    ADD COLUMN IF NOT EXISTS image_public_id TEXT,
    ADD COLUMN IF NOT EXISTS image_format TEXT,
    ADD COLUMN IF NOT EXISTS image_bytes INTEGER,
    ADD COLUMN IF NOT EXISTS image_width INTEGER,
    ADD COLUMN IF NOT EXISTS image_height INTEGER
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS community_chat_message_reads (
      message_id BIGINT NOT NULL REFERENCES community_chat_messages(id) ON DELETE CASCADE,
      telegram_id TEXT NOT NULL,
      seen_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (message_id, telegram_id)
    )
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_community_chat_message_reads_user
    ON community_chat_message_reads (telegram_id, seen_at)
  `);

  // Community Chat Reactions: lưu reaction mỗi tài khoản trên từng tin nhắn (tự xóa theo tin nhắn nhờ ON DELETE CASCADE).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS community_chat_message_reactions (
      message_id BIGINT NOT NULL REFERENCES community_chat_messages(id) ON DELETE CASCADE,
      telegram_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (message_id, telegram_id)
    )
  `);

  await pool.query(`
    ALTER TABLE community_chat_message_reactions
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_community_chat_message_reactions_message
    ON community_chat_message_reactions (message_id, emoji, updated_at)
  `);

  // Community Chat Background Library Phase 1: shared image library + singleton active selection.
  // Image binaries live in durable Cloudinary storage; PostgreSQL stores metadata only.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS community_chat_backgrounds (
      id BIGSERIAL PRIMARY KEY,
      public_id TEXT NOT NULL UNIQUE,
      secure_url TEXT NOT NULL,
      format TEXT NOT NULL CHECK (format IN ('jpg', 'jpeg', 'png', 'webp')),
      bytes BIGINT NOT NULL CHECK (bytes > 0 AND bytes <= 5242880),
      width INTEGER NOT NULL CHECK (width > 0),
      height INTEGER NOT NULL CHECK (height > 0),
      created_by TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS community_chat_background_state (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      background_id BIGINT REFERENCES community_chat_backgrounds(id) ON DELETE SET NULL,
      updated_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await pool.query(`
    INSERT INTO community_chat_background_state (id, background_id)
    VALUES (1, NULL)
    ON CONFLICT (id) DO NOTHING
  `);

  // Community Chat: trạng thái ảnh nền riêng cho từng tài khoản.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS community_chat_background_user_state (
      telegram_id TEXT PRIMARY KEY,
      background_id BIGINT
        REFERENCES community_chat_backgrounds(id)
        ON DELETE SET NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Index hỗ trợ truy vấn các tài khoản đang sử dụng một ảnh nền.
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_community_chat_background_user_state_background
    ON community_chat_background_user_state (background_id)
  `);

  // Chuyển lựa chọn hiện tại sang tài khoản Owner,
  // nếu trạng thái cũ có ghi nhận người thực hiện.
  await pool.query(`
    INSERT INTO community_chat_background_user_state
      (telegram_id, background_id)
    SELECT updated_by, background_id
    FROM community_chat_background_state
    WHERE id = 1
      AND updated_by IS NOT NULL
      AND background_id IS NOT NULL
    ON CONFLICT (telegram_id) DO NOTHING
  `);

  // Community Game — Bầu Cua Đại Chiến: ví Xu bền vững theo tài khoản Telegram.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS game_wallets (
      telegram_id TEXT PRIMARY KEY,
      balance BIGINT NOT NULL DEFAULT 2000 CHECK (balance >= 0),
      total_won BIGINT NOT NULL DEFAULT 0,
      matches_won INTEGER NOT NULL DEFAULT 0,
      last_relief_at TIMESTAMPTZ,
      last_checkin_date TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    ALTER TABLE game_wallets
    ADD COLUMN IF NOT EXISTS last_checkin_date TEXT
  `);

  // Sổ nợ Xu P2P (Ai nợ? / Nợ ai?)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS game_coin_debts (
      lender_telegram_id TEXT NOT NULL,
      borrower_telegram_id TEXT NOT NULL,
      amount BIGINT NOT NULL DEFAULT 0 CHECK (amount >= 0),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (lender_telegram_id, borrower_telegram_id)
    )
  `);

  // Trạng thái cấu hình game toàn cục (Owner bật/tắt game)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS game_global_state (
      key TEXT PRIMARY KEY,
      value_json JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Pet Shop Phase 2: Kho Pet đã sở hữu và trạng thái trang bị theo tài khoản Telegram.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_pets (
      telegram_id TEXT NOT NULL,
      pet_id TEXT NOT NULL,
      is_equipped BOOLEAN NOT NULL DEFAULT FALSE,
      level INTEGER NOT NULL DEFAULT 1,
      purchased_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (telegram_id, pet_id)
    )
  `);

  await pool.query(`
    ALTER TABLE user_pets
    ADD COLUMN IF NOT EXISTS level INTEGER NOT NULL DEFAULT 1
  `);

  await pool.query(`
    ALTER TABLE user_pets
    ADD COLUMN IF NOT EXISTS nickname TEXT DEFAULT NULL
  `);

  await pool.query(`
    ALTER TABLE user_pets
    ADD COLUMN IF NOT EXISTS exp INTEGER NOT NULL DEFAULT 0
  `);

  await pool.query(`
    ALTER TABLE user_pets
    ADD COLUMN IF NOT EXISTS last_fed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_user_pets_equipped
    ON user_pets (telegram_id, is_equipped)
  `);

  // Pet Heaven: Kho thức ăn theo loài & Kho nhà Pet House
  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_pet_foods (
      telegram_id TEXT NOT NULL,
      food_id TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (telegram_id, food_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_pet_houses (
      id SERIAL PRIMARY KEY,
      telegram_id TEXT NOT NULL,
      house_id TEXT NOT NULL,
      pos_x INTEGER,
      pos_y INTEGER,
      is_placed BOOLEAN NOT NULL DEFAULT FALSE,
      purchased_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (telegram_id, house_id)
    )
  `);

  await pool.query(`
    ALTER TABLE user_pet_houses
    ADD COLUMN IF NOT EXISTS flip_x BOOLEAN NOT NULL DEFAULT FALSE
  `);

  await pool.query(`
    ALTER TABLE game_wallets
    ADD COLUMN IF NOT EXISTS last_pet_income_at TIMESTAMPTZ DEFAULT NULL
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS flappy_bird_scores (
      id SERIAL PRIMARY KEY,
      telegram_id TEXT NOT NULL,
      player_name TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      coins_earned INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS sindes_scores (
      id SERIAL PRIMARY KEY,
      telegram_id TEXT NOT NULL,
      player_name TEXT NOT NULL,
      wave INTEGER NOT NULL DEFAULT 1,
      kills INTEGER NOT NULL DEFAULT 0,
      total_dmg INTEGER NOT NULL DEFAULT 0,
      hero_id TEXT NOT NULL DEFAULT 'kael',
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  console.log('🗄️ PostgreSQL: Database ready');
}

async function loadSongsFromDatabase() {
  const result = await pool.query(`
    SELECT
      id,
      url,
      title,
      user_name AS user,
      telegram_id AS "telegramId",
      created_at
    FROM songs
    ORDER BY id ASC
  `);

  songs = result.rows;

  console.log(`🎵 Đã tải ${songs.length} bài hát từ PostgreSQL`);
}

async function loadBlockedSongsFromDatabase() {
  const result = await pool.query(`
    SELECT
      id,
      video_id AS "videoId",
      url,
      title,
      user_name AS user,
      telegram_id AS "telegramId",
      blocked_reason AS "blockedReason",
      blocked_at AS "blockedAt"
    FROM blocked_songs
    ORDER BY id ASC
  `);

  blockedSongs = result.rows;

  console.log(`🚫 Đã tải ${blockedSongs.length} bài hát trong blacklist từ PostgreSQL`);
}

/**
 * Chuyển một bài hát từ danh sách songs sang blacklist trong cùng một transaction.
 * Dùng cho thao tác Admin Delete.
 */
async function blockSongAndRemove(songId, reason = 'manual_delete') {
  const normalizedId = Number.parseInt(songId, 10);

  if (!Number.isInteger(normalizedId) || normalizedId <= 0) {
    const error = new Error('ID bài hát không hợp lệ');
    error.code = 'INVALID_SONG_ID';
    throw error;
  }

  if (reason !== 'manual_delete') {
    const error = new Error('Lý do blacklist không hợp lệ');
    error.code = 'INVALID_BLOCK_REASON';
    throw error;
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Khóa đúng bài hát trong transaction để tránh hai thao tác xóa chạy đồng thời.
    const songResult = await client.query(`
      SELECT
        id,
        video_id AS "videoId",
        url,
        title,
        user_name AS "user",
        telegram_id AS "telegramId"
      FROM songs
      WHERE id = $1
      FOR UPDATE
    `, [normalizedId]);

    if (songResult.rowCount === 0) {
      await client.query('ROLLBACK');
      return null;
    }

    const song = songResult.rows[0];
    const videoId = song.videoId || getYouTubeVideoId(song.url);

    if (!videoId) {
      const error = new Error('Bài hát không có YouTube video_id hợp lệ để đưa vào blacklist');
      error.code = 'MISSING_VIDEO_ID';
      throw error;
    }

    // Ghi vào blacklist trước khi xóa khỏi songs.
    // ON CONFLICT giúp thao tác idempotent nếu video_id đã có trong blacklist.
    let blockedResult = await client.query(`
      INSERT INTO blocked_songs (
        video_id,
        url,
        title,
        user_name,
        telegram_id,
        blocked_reason
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (video_id) DO NOTHING
      RETURNING
        id,
        video_id AS "videoId",
        url,
        title,
        user_name AS "user",
        telegram_id AS "telegramId",
        blocked_reason AS "blockedReason",
        blocked_at AS "blockedAt"
    `, [
      videoId,
      song.url,
      song.title,
      song.user,
      song.telegramId,
      reason
    ]);

    let blockedSong;

    if (blockedResult.rowCount > 0) {
      blockedSong = blockedResult.rows[0];
    } else {
      const existingResult = await client.query(`
        SELECT
          id,
          video_id AS "videoId",
          url,
          title,
          user_name AS "user",
          telegram_id AS "telegramId",
          blocked_reason AS "blockedReason",
          blocked_at AS "blockedAt"
        FROM blocked_songs
        WHERE video_id = $1
      `, [song.videoId]);

      blockedSong = existingResult.rows[0];
    }

    const deleteResult = await client.query(
      'DELETE FROM songs WHERE id = $1 RETURNING id',
      [normalizedId]
    );

    if (deleteResult.rowCount === 0) {
      throw new Error('Bài hát không còn tồn tại khi thực hiện xóa');
    }

    await client.query('COMMIT');

    // Chỉ cập nhật RAM sau khi transaction PostgreSQL đã commit thành công.
    songs = songs.filter(songItem => String(songItem.id) !== String(normalizedId));
    syncAutoPlayModeWithSongCount();

    if (blockedSong) {
      const existingIndex = blockedSongs.findIndex(
        item => String(item.videoId) === String(blockedSong.videoId)
      );

      if (existingIndex >= 0) {
        blockedSongs[existingIndex] = blockedSong;
      } else {
        blockedSongs.push(blockedSong);
      }
    }

    return {
      song,
      blockedSong
    };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('❌ Lỗi ROLLBACK khi blacklist bài hát:', rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}

const BOT_TOKEN = process.env.BOT_TOKEN;
const WEBAPP_URL = process.env.WEBAPP_URL || 'https://gems-music-game.onrender.com';
const MAIN_MINI_APP_URL = 'https://t.me/GU3B_Radio_Bot/music3B';

const ADMIN_IDS = new Set(
  (process.env.ADMIN_IDS || '')
    .split(',')
    .map(id => id.trim())
    .filter(Boolean)
);

const bot = BOT_TOKEN ? new Telegraf(BOT_TOKEN) : null;

// Step 8I: cố gắng bổ sung thông tin hồ sơ Telegram khi Owner cấp quyền
// cho một Telegram ID chưa từng mở Mini App. Nếu Bot API không tra được
// user (ví dụ user chưa từng tương tác với bot), việc cấp quyền vẫn tiếp tục.
async function resolveAndUpsertTelegramUser(telegramId) {
  if (!bot || !telegramId) return false;

  try {
    const chat = await bot.telegram.getChat(String(telegramId));
    if (!chat || chat.type !== 'private') return false;

    await pool.query(`
      INSERT INTO users (telegram_id, username, first_name, last_name)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (telegram_id)
      DO UPDATE SET
        username = EXCLUDED.username,
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name
    `, [
      String(telegramId),
      chat.username || null,
      chat.first_name || null,
      chat.last_name || null
    ]);

    return true;
  } catch (error) {
    console.warn(
      `⚠️ Không thể lấy thông tin Telegram user ${telegramId} từ Bot API:`,
      error.message
    );
    return false;
  }
}

async function getAdminRole(telegramId) {
  if (telegramId === null || telegramId === undefined) {
    return null;
  }

  const id = String(telegramId);

  // ADMIN_IDS vẫn được giữ làm bootstrap/emergency owner.
  // Nếu DB gặp sự cố, các ID này vẫn giữ được quyền quản trị.
  if (ADMIN_IDS.has(id)) {
    return 'owner';
  }

  try {
    const result = await pool.query(
      'SELECT role FROM admin_users WHERE telegram_id = $1 LIMIT 1',
      [id]
    );
    return result.rows[0]?.role || null;
  } catch (error) {
    // Không mở quyền cho user khi DB lỗi. Chỉ ADMIN_IDS được phép
    // tiếp tục hoạt động nhờ cơ chế emergency ở trên.
    console.error('❌ Không thể kiểm tra quyền Admin từ database:', error.message);
    return null;
  }
}

async function isAdmin(telegramId) {
  const role = await getAdminRole(telegramId);
  return role === 'owner' || role === 'admin';
}

// Step 8E: Owner-only authorization for Admin management.
// ADMIN_IDS luôn là owner bootstrap/emergency; owner trong DB cũng được bảo vệ.
async function requireTelegramOwner(req, res) {
  const initData = req.body?.initData || '';
  const auth = validateTelegramInitData(initData);

  if (!auth.valid) {
    res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
    return { ok: false };
  }

  const telegramId = String(auth.user.id);
  const role = await getAdminRole(telegramId);

  if (role !== 'owner') {
    res.status(403).json({
      success: false,
      message: 'Chỉ Owner mới có quyền quản lý Admin.'
    });
    return { ok: false };
  }

  return { ok: true, user: auth.user, role };
}

function normalizeManagedTelegramId(value) {
  const id = String(value ?? '').trim();
  if (!/^\d+$/.test(id) || id.length > 32) return null;
  return id;
}

// Step 8H: Ghi audit cho thay đổi quyền Admin.
// Audit failure không làm hỏng thao tác grant/revoke đã thành công,
// nhưng luôn được ghi log server để có thể phát hiện và xử lý.
async function logAdminAudit({ actorTelegramId, action, targetTelegramId = null, details = null }) {
  try {
    await pool.query(`
      INSERT INTO admin_audit_logs (
        actor_telegram_id, action, target_telegram_id, details
      )
      VALUES ($1, $2, $3, $4::jsonb)
    `, [
      String(actorTelegramId),
      action,
      targetTelegramId == null ? null : String(targetTelegramId),
      details == null ? null : JSON.stringify(details)
    ]);
    return true;
  } catch (error) {
    console.error('❌ Không thể ghi Admin audit log:', error.message);
    return false;
  }
}

// Step 8D: ghi nhận user Telegram sau khi authenticate thành công.
// Chỉ dùng registry users để lưu thông tin cơ bản + thời điểm hoạt động gần nhất.
// Không thay đổi quyền Admin và không tạo thêm state người dùng ở RAM.
async function upsertTelegramUser(authUser) {
  if (!authUser?.id) return;

  await pool.query(`
    INSERT INTO users (telegram_id, username, first_name, last_name, last_seen_at)
    VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
    ON CONFLICT (telegram_id)
    DO UPDATE SET
      username = EXCLUDED.username,
      first_name = EXCLUDED.first_name,
      last_name = EXCLUDED.last_name,
      last_seen_at = CURRENT_TIMESTAMP
  `, [
    String(authUser.id),
    authUser.username || null,
    authUser.first_name || null,
    authUser.last_name || null
  ]);
}

function validateTelegramInitData(initData) {
  if (!initData || !BOT_TOKEN) {
    return {
      valid: false,
      message: 'Thiếu Telegram initData hoặc BOT_TOKEN'
    };
  }

  try {
    const params = new URLSearchParams(initData);
    const receivedHash = params.get('hash');

    if (!receivedHash) {
      return {
        valid: false,
        message: 'Không có hash'
      };
    }

    params.delete('hash');

    const dataCheckString = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`)
      .join('\n');

    const secretKey = crypto
      .createHmac('sha256', 'WebAppData')
      .update(BOT_TOKEN)
      .digest();

    const calculatedHash = crypto
      .createHmac('sha256', secretKey)
      .update(dataCheckString)
      .digest('hex');

    const calculated = Buffer.from(calculatedHash, 'hex');
    const received = Buffer.from(receivedHash, 'hex');

    if (calculated.length !== received.length || !crypto.timingSafeEqual(calculated, received)) {
      return {
        valid: false,
        message: 'Chữ ký Telegram không hợp lệ'
      };
    }

    const authDate = Number(params.get('auth_date'));

    if (!Number.isSafeInteger(authDate) || authDate <= 0) {
      return {
        valid: false,
        message: 'auth_date không hợp lệ'
      };
    }

    const maxAge = 24 * 60 * 60;
    const maxFutureSkew = 60;
    const now = Math.floor(Date.now() / 1000);
    const age = now - authDate;

    if (age > maxAge) {
      return {
        valid: false,
        message: 'Telegram initData đã hết hạn'
      };
    }

    // Không chấp nhận initData có auth_date nằm quá xa trong tương lai.
    // Điều này tránh việc một credential có timestamp bất thường vượt qua
    // kiểm tra tuổi chỉ vì phép tính `now - authDate` cho ra số âm.
    if (age < -maxFutureSkew) {
      return {
        valid: false,
        message: 'Telegram initData có auth_date không hợp lệ'
      };
    }

    const userRaw = params.get('user');

    if (!userRaw) {
      return {
        valid: false,
        message: 'Không có thông tin user'
      };
    }

    const user = JSON.parse(userRaw);

    if (!user || typeof user !== 'object' || Array.isArray(user)) {
      return {
        valid: false,
        message: 'Thông tin user Telegram không hợp lệ'
      };
    }

    if (!user.id) {
      return {
        valid: false,
        message: 'Không xác định được Telegram user ID'
      };
    }

    return {
      valid: true,
      user
    };

  } catch (error) {
    console.error('Lỗi xác thực Telegram initData:', error);

    return {
      valid: false,
      message: 'initData không hợp lệ'
    };
  }
}

let isFormOpen = true;

let songs = [];
// Danh sách blacklist được cache trong RAM sau khi tải từ PostgreSQL.
// Phase 2 bắt đầu sử dụng cache này cho thao tác Admin Delete.
let blockedSongs = [];
let lastWinner = null;
let lastAction = null;

// ==================== ONLINE USERS / CONNECTIONS ====================
// Đếm user Telegram duy nhất, đồng thời theo dõi số socket đang kết nối.
// Một Telegram user mở nhiều thiết bị vẫn chỉ tính là 1 user online.
const onlineUsers = new Map();
const socketPresence = new Map();
const socketAuth = new Map();

function detectDeviceType(deviceInfo = {}) {
  const info = deviceInfo || {}; // null/0/false coalesce to empty info
  const platform = String(info.platform || '').toLowerCase();
  const userAgent = String(info.userAgent || '').toLowerCase();

  // Tablet: iPad hoặc Android không có chuỗi "mobile".
  if (
    userAgent.includes('ipad') ||
    platform === 'ipad' ||
    (userAgent.includes('android') && !userAgent.includes('mobile'))
  ) {
    return 'tablet';
  }

  // Máy tính: Telegram Desktop hoặc trình duyệt desktop.
  if (
    ['tdesktop', 'macos', 'windows', 'linux'].includes(platform) ||
    userAgent.includes('windows nt') ||
    userAgent.includes('macintosh') ||
    userAgent.includes('x11') ||
    (userAgent.includes('linux') && !userAgent.includes('android'))
  ) {
    return 'computer';
  }

  // Còn lại ưu tiên coi là điện thoại.
  return 'phone';
}

async function refreshOnlineUserPet(telegramId) {
  const tid = String(telegramId || '');
  const entry = onlineUsers.get(tid);
  if (!entry) return false;
  try {
    const pRes = await pool.query(
      'SELECT pet_id FROM user_pets WHERE telegram_id = $1 ORDER BY is_equipped DESC, purchased_at DESC LIMIT 1',
      [tid]
    );
    const petId = pRes.rows[0]?.pet_id || null;
    const pet = petId ? PET_CATALOG_MAP.get(petId) : null;
    const nextPet = pet ? { id: pet.id, name: pet.name, spriteUrl: pet.spriteUrl, spriteRows: pet.spriteRows || 6 } : null;
    const changed = JSON.stringify(entry.pet || null) !== JSON.stringify(nextPet);
    entry.pet = nextPet;
    return changed;
  } catch (err) {
    console.warn('⚠️ Không thể lấy pet online cho', tid, err?.message);
    return false;
  }
}

async function addOnlineUser(socket, authUser, deviceInfo = {}, adminRole = undefined) {
  const telegramId = String(authUser.id);
  const userName =
    [authUser.first_name, authUser.last_name]
      .filter(Boolean)
      .join(' ')
      .trim() ||
    authUser.username ||
    'Người dùng';

  // Nếu socket này từng đăng nhập user khác, gỡ presence cũ trước.
  removeOnlineUser(socket.id, false);

  let entry = onlineUsers.get(telegramId);
  if (!entry) {
    entry = {
      telegramId,
      name: userName,
      pet: null,
      connections: new Map()
    };
    onlineUsers.set(telegramId, entry);
  } else {
    entry.name = userName;
  }

  await refreshOnlineUserPet(telegramId);

  entry.connections.set(socket.id, {
    device: detectDeviceType(deviceInfo)
  });

  socketPresence.set(socket.id, telegramId);
  socketAuth.set(socket.id, {
    telegramId,
    adminRole: adminRole || null,
    isAdmin: (adminRole === 'owner' || adminRole === 'admin')
  });
}

// Step 8F: đồng bộ quyền Admin realtime cho mọi socket đang đăng nhập
// cùng Telegram ID. HTTP API vẫn kiểm tra DB độc lập; helper này chỉ cập nhật
// trạng thái quyền đã cache trên socket để grant/revoke có hiệu lực ngay.
async function refreshRealtimeAdminPermission(telegramId, knownRole = undefined) {
  const id = String(telegramId);
  // Sau grant/revoke, caller đã biết chính xác role vừa ghi vào DB.
  // Dùng role đó để tránh một DB read-back lỗi làm revoke nhầm quyền realtime
  // hoặc trả 500 sau khi mutation đã thành công.
  const adminRole = knownRole === undefined ? await getAdminRole(id) : knownRole;
  const isAdminNow = adminRole === 'owner' || adminRole === 'admin';
  let changed = false;
  let revokedController = false;

  for (const [socketId, authState] of socketAuth.entries()) {
    if (String(authState?.telegramId) !== id) continue;

    const socket = io.sockets.sockets.get(socketId);
    if (!socket) continue;

    const wasAdmin = socket.isAdmin === true;
    const roleChanged = socket.adminRole !== adminRole;
    const adminChanged = wasAdmin !== isAdminNow;

    socket.adminRole = adminRole;
    socket.isAdmin = isAdminNow;
    authState.adminRole = adminRole;
    authState.isAdmin = isAdminNow;

    if (roleChanged || adminChanged) {
      changed = true;
      socket.emit('adminStatus', {
        isAdmin: isAdminNow,
        authenticated: true,
        telegramId: id,
        adminRole: adminRole || null,
        realtime: true
      });
    }

    if (!isAdminNow) {
      // Revoke quyền phải đồng thời loại socket khỏi các watcher room để
      // tài khoản đã mất quyền không tiếp tục nhận tín hiệu My Playlist.
      for (const room of Array.from(socket.rooms)) {
        if (room.startsWith('myplaylist-watch:')) socket.leave(room);
      }
    }

    if (!isAdminNow && socket.id === autoPlayControllerSocketId) {
      revokedController = true;
    }
  }

  // Admin bị revoke không thể tiếp tục giữ quyền điều khiển Auto Play.
  // Tự chuyển controller sang Admin khác nếu danh sách còn từ 2 bài.
  if (revokedController) {
    syncAutoPlayModeWithSongCount();
    broadcastState();
    console.log(`🔄 Auto Play cập nhật controller sau khi quyền Admin của ${id} bị thu hồi.`);
  }

  if (changed) {
    broadcastOnlineSummary();
  }

  return {
    telegramId: id,
    adminRole,
    isAdmin: isAdminNow,
    changed
  };
}

function removeOnlineUser(socketId, shouldBroadcast = true) {
  const telegramId = socketPresence.get(socketId);
  if (!telegramId) {
    socketAuth.delete(socketId);
    return;
  }

  const entry = onlineUsers.get(telegramId);
  if (entry) {
    entry.connections.delete(socketId);
    if (entry.connections.size === 0) {
      onlineUsers.delete(telegramId);
    }
  }

  socketPresence.delete(socketId);
  socketAuth.delete(socketId);

  if (shouldBroadcast) {
    broadcastOnlineSummary();
  }
}

function getOnlineSummary() {
  const devices = {
    phone: 0,
    computer: 0,
    tablet: 0
  };

  let connections = 0;

  for (const entry of onlineUsers.values()) {
    for (const connection of entry.connections.values()) {
      connections += 1;
      const type = connection.device;
      if (Object.prototype.hasOwnProperty.call(devices, type)) {
        devices[type] += 1;
      }
    }
  }

  return {
    users: onlineUsers.size,
    connections,
    devices,
    roster: Array.from(onlineUsers.values())
      .map(e => ({ telegramId: e.telegramId, name: e.name, pet: e.pet || null }))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'))
  };
}

function broadcastOnlineSummary() {
  io.emit('onlineUsers', getOnlineSummary());
}

function getOnlineDetails() {
  return Array.from(onlineUsers.values())
    .map(entry => {
      const devices = {
        phone: 0,
        computer: 0,
        tablet: 0
      };

      for (const connection of entry.connections.values()) {
        if (Object.prototype.hasOwnProperty.call(devices, connection.device)) {
          devices[connection.device] += 1;
        }
      }

      return {
        telegramId: entry.telegramId,
        name: entry.name,
        connections: entry.connections.size,
        devices
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

// Khóa toàn bộ các thao tác làm thay đổi trạng thái game hiện tại.
// Vote, Play, Spin, Auto Play, Reset, Delete và Health=0 đều đi qua cùng
// một hàng đợi để tránh race-condition khi nhiều request đến đồng thời.
let gameMutationQueue = Promise.resolve();
function enqueueGameMutation(task) {
  const run = gameMutationQueue.then(task, task);
  gameMutationQueue = run.catch(() => {});
  return run;
}

// ==================== REALTIME PLAYBACK STATE ====================
// Server là nguồn sự thật cho trạng thái phát. Không lưu vào PostgreSQL và
// không broadcast currentTime liên tục; client tự tính vị trí từ startedAt.
const SPIN_ANIMATION_MS = 4000;
let spinLockedUntil = 0;

function isServerSpinInProgress(now = Date.now()) {
  return Number.isFinite(spinLockedUntil) && now < spinLockedUntil;
}

function clearServerSpinLock() {
  spinLockedUntil = 0;
}

let playbackVersion = 0;
let playbackState = {
  songId: null,
  status: 'stopped',
  position: 0,
  startedAt: null,
  version: 0
};

function setPlaybackState({
  songId = null,
  status = 'stopped',
  position = 0,
  startedAt = null
} = {}) {
  playbackVersion += 1;

  playbackState = {
    songId: songId == null ? null : Number(songId),
    status,
    position: Math.max(0, Number(position) || 0),
    startedAt: startedAt == null ? null : Number(startedAt),
    version: playbackVersion
  };

  return { ...playbackState };
}

// ==================== GLOBAL VOLUME STATE (PHASE 6D.1) ====================
// Volume là trạng thái dùng chung của toàn bộ Radio. Chỉ Admin được phép
// thay đổi; server là nguồn sự thật và không lưu volume vào PostgreSQL ở phase này.
const DEFAULT_GLOBAL_VOLUME = 70;
let globalVolume = DEFAULT_GLOBAL_VOLUME;
let globalVolumeVersion = 0;

function setGlobalVolume(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;

  const nextVolume = Math.max(0, Math.min(100, Math.round(numeric)));
  globalVolume = nextVolume;
  globalVolumeVersion += 1;
  return globalVolume;
}

function getGlobalVolume() {
  return globalVolume;
}

function broadcastGlobalVolume() {
  io.emit('volumeState', {
    volume: getGlobalVolume(),
    version: globalVolumeVersion
  });
}

function getPlaybackState() {
  // Phase 6C: gửi mốc thời gian server để client có thể ước lượng
  // chênh lệch đồng hồ và tính vị trí authoritative chính xác hơn.
  // serverNow chỉ là metadata realtime, không lưu DB và không làm tăng version.
  return {
    ...playbackState,
    serverNow: Date.now()
  };
}

function stopPlayback() {
  return setPlaybackState({
    songId: null,
    status: 'stopped',
    position: 0,
    startedAt: null
  });
}

function startPlayback(songId, position = 0, delayMs = 0) {
  const startedAt = Date.now() + Math.max(0, Number(delayMs) || 0);

  return setPlaybackState({
    songId,
    status: 'playing',
    position,
    startedAt
  });
}

function getCurrentPlaybackPosition() {
  if (playbackState.songId == null) return 0;
  const basePosition = Math.max(0, Number(playbackState.position) || 0);
  if (playbackState.status !== 'playing') return basePosition;

  const startedAt = Number(playbackState.startedAt);
  if (!Number.isFinite(startedAt)) return basePosition;

  const elapsed = Math.max(0, (Date.now() - startedAt) / 1000);
  return basePosition + elapsed;
}

function pausePlayback() {
  return setPlaybackState({
    songId: playbackState.songId,
    status: 'paused',
    position: getCurrentPlaybackPosition(),
    startedAt: null
  });
}

async function performSpin(initiatorSocketId = null, actionUser = null) {
  if (isServerSpinInProgress()) {
    return {
      success: false,
      code: 'SPIN_IN_PROGRESS',
      message: '🎡 Vòng quay đang quay, vui lòng chờ kết quả!'
    };
  }

  if (lastWinner) {
    await pool.query(
      'DELETE FROM songs WHERE id = $1',
      [lastWinner.id]
    );

    songs = songs.filter(song => String(song.id) !== String(lastWinner.id));

    lastWinner = null;
    lastAction = null;
  }

  if (songs.length === 0) {
    clearServerSpinLock();
    stopPlayback();
    broadcastState();
    return { success: false, message: 'Danh sách bài hát đã hết!' };
  }

  // Snapshot chính xác danh sách mà vòng quay phải hiển thị.
  // Client dùng snapshot này + winner.id để tránh lệch index khi stateUpdate đến.
  const spinSongs = songs.map(song => ({ ...song }));
  const selectedIndex = Math.floor(Math.random() * spinSongs.length);
  const winner = spinSongs[selectedIndex];
  lastWinner = winner;
  spinLockedUntil = Date.now() + SPIN_ANIMATION_MS;
  syncAutoPlayModeWithSongCount();
  startPlayback(winner.id, 0, SPIN_ANIMATION_MS);
  lastAction = actionUser ? { type: 'spin', user: actionUser } : null;

  const spinPayload = {
    selectedIndex,
    winner,
    spinSongs,
    initiatorSocketId,
    action: lastAction,
    playback: getPlaybackState()
  };

  io.emit('triggerSpin', spinPayload);
  broadcastState();
  return {
    success: true,
    ...spinPayload
  };
}

  // --- CÁC LỆNH BOT TELEGRAM ---
  if (bot) {
  const sendWebAppButton = (ctx) => {
    const miniAppUrl = 'https://t.me/GU3B_Radio_Bot/music3B';

    ctx.reply(
      '🎧 Bấm vào bên dưới để gửi nhạc',
      Markup.inlineKeyboard([
        [
          Markup.button.url(
            '𝄞 Mở GEMS Radio',
            MAIN_MINI_APP_URL
          )
        ]
      ])
    );
  };

  // Nhận lệnh /start và /musicgems
  bot.command(['start', 'radio', 'music'], sendWebAppButton);

  // Inline Mode: @TênBot
  bot.on('inline_query', async (ctx) => {
    try {
      await ctx.answerInlineQuery([
        {
          type: 'article',
          id: 'gems_music_game',
          title: '𝄞 Mở GEMS Radio',
          description: 'Mở Mini App để gửi nhạc',
          input_message_content: {
            message_text: '🎧 Mở Mini App để gửi nhạc'
          },
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: '𝄞 Mở GEMS Radio',
                  web_app: {
                    url: WEBAPP_URL
                  }
                }
              ]
            ]
          }
        }
      ]);
    } catch (error) {
      console.error('❌ Lỗi Inline Mode:', error);
    }
  });

  // Mọi lệnh quản trị (spin/toggle/reset/list) chỉ dành cho Admin.
  const requireBotAdmin = async (ctx) => isAdmin(ctx.from?.id);
  const denyNonAdmin = (ctx) => ctx.reply('⛔ Lệnh này chỉ dành cho Admin.');

  bot.command('spin', async (ctx) => {
    if (!(await requireBotAdmin(ctx))) return denyNonAdmin(ctx);
    const result = await enqueueGameMutation(() => performSpin());
    if (!result.success) {
      ctx.reply(`⚠️ ${result.message}`);
    } else {
      ctx.reply(`🎡 Đã quay! Bài trúng thưởng: ${result.winner.user} - ${result.winner.url}`);
    }
  });

  bot.command('toggle', async (ctx) => {
    if (!(await requireBotAdmin(ctx))) return denyNonAdmin(ctx);
    isFormOpen = !isFormOpen;
    broadcastState();
    ctx.reply(`📢 Trạng thái form: ${isFormOpen ? '🟢 Đang MỞ' : '🔴 Đã ĐÓNG'}`);
  });

  bot.command('reset', async (ctx) => {
    if (!(await requireBotAdmin(ctx))) return denyNonAdmin(ctx);
    await enqueueGameMutation(async () => {
      await pool.query('DELETE FROM songs');

      songs = [];
      lastWinner = null;
      clearServerSpinLock();
      stopPlayback();
      lastAction = null;

      syncAutoPlayModeWithSongCount();
      broadcastState();
    });

    ctx.reply('🧹 Đã xóa sạch danh sách bài hát!');
  });

  bot.command('list', async (ctx) => {
    if (!(await requireBotAdmin(ctx))) return denyNonAdmin(ctx);
    if (songs.length === 0) {
      return ctx.reply('📋 Danh sách bài hát hiện đang trống.');
    }
    const listStr = songs.map((s, i) => `${i + 1}. ${s.user}: ${s.url}`).join('\n');
    ctx.reply(`📋 **Danh sách bài hát (${songs.length}):**\n\n${listStr}`);
  });

  // Tự động đăng ký Menu lệnh
  bot.telegram.setMyCommands([
    { command: 'radio', description: 'Mở Vòng Quay Nhạc' },
    { command: 'music', description: 'Mở Vòng Quay Nhạc' },
    { command: 'spin', description: 'Quay ngẫu nhiên bài hát' },
    { command: 'toggle', description: 'Bật/Tắt form gửi bài' },
    { command: 'list', description: 'Xem danh sách bài hát' },
    { command: 'reset', description: 'Xóa toàn bộ danh sách' }
  ]).catch(err => console.error('Lỗi thiết lập menu lệnh:', err));

  bot.telegram.setChatMenuButton({
    menu_button: {
      type: 'web_app',
      text: '𝄞 Mở GEMS Radio',
      web_app: { url: WEBAPP_URL }
    }
  }).then(() => console.log('📱 Menu Telegram đã trỏ tới Mini App:', WEBAPP_URL))
    .catch(err => console.error('Lỗi thiết lập Menu Mini App:', err));

  bot.launch()
    .then(() => console.log('🤖 Bot Telegram đã khởi chạy thành công!'))
    .catch(err => console.error('Lỗi khởi chạy Bot:', err));
  }
// --- API HTTP & SOCKET.IO ---
app.use(express.json());

// Security headers (X-Frame-Options, nosniff, HSTS, ...)
// connectSrc cho phép Telegram Widget + YouTube iframe + Socket.IO;
// frameSrc cho phép nhúng YouTube player.
app.use(helmet({
  // Telegram Web mở Mini App bên trong iframe trên web.telegram.org.
  // Helmet mặc định gửi X-Frame-Options: SAMEORIGIN, làm trình duyệt chặn
  // Telegram Web nhúng domain của Mini App. Tắt header cũ và dùng CSP
  // frame-ancestors bên dưới để chỉ cho phép chính app + Telegram Web.
  xFrameOptions: false,

  // YouTube Error 153 trên iOS/WKWebView: YouTube cần HTTP Referer
  // hoặc một cơ chế nhận diện client tương đương. Chỉ gửi origin cho
  // request cross-origin để giữ riêng tư nhưng vẫn nhận diện được embed.
  referrerPolicy: {
    policy: 'strict-origin-when-cross-origin'
  },

  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      // index.html hiện chứa JavaScript inline. Nếu không cho phép inline script,
      // toàn bộ code Telegram + Socket.IO phía client sẽ không chạy và UI sẽ
      // đứng mãi ở "⏳ Đang kết nối...".
    scriptSrc: ["'self'", "'unsafe-inline'", "https://telegram.org", "https://www.youtube.com", "https://s.ytimg.com", "https://esm.sh"],
    connectSrc: ["'self'", "https://telegram.org", "https://www.youtube.com", "https://api.cloudinary.com", "wss:", "ws:"],
      frameSrc: ["https://www.youtube.com", "https://www.youtube-nocookie.com"],

      // Cho phép Telegram Web nhúng Mini App, nhưng không mở iframe cho website khác.
      frameAncestors: ["'self'", "https://web.telegram.org"],

      imgSrc: ["'self'", "data:", "blob:", "https://i.ytimg.com", "https://koboyo.com", "https://res.cloudinary.com"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"]
    }
  },
  crossOriginEmbedderPolicy: false // cần cho YouTube iframe embed
}));

// Chống spam API: 60 request/phút cho mỗi IP.
const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Quá nhiều yêu cầu, vui lòng thử lại sau.' }
});
app.use('/api/', apiLimiter);

// Rate-limit theo USER Telegram: nhiều người dùng chung 1 IP (NAT/VPN)
// sẽ không làm cạn quota của nhau, và attacker không thể đổi IP để bypass.
// initData được verify chữ ký trước khi dùng để định danh.
function getTelegramUserIdFromRequest(req) {
  const initData = req.body?.initData || '';
  const auth = validateTelegramInitData(initData);
  return auth.valid ? `tg:${auth.user.id}` : null;
}

const { ipKeyGenerator } = require('express-rate-limit');

const userLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    getTelegramUserIdFromRequest(req) || ipKeyGenerator(req.ip),
  message: { success: false, message: 'Bạn đã gửi quá nhiều yêu cầu, vui lòng thử lại sau.' }
});
app.use('/api/', userLimiter);

// ==================== COMMUNITY CHAT PHASE 2 ====================
const COMMUNITY_CHAT_ROOM = 'community-chat';
const COMMUNITY_CHAT_RETENTION_HOURS = 6;
const COMMUNITY_CHAT_CLEANUP_INTERVAL_MS = 10 * 1000;
const COMMUNITY_CHAT_CLEANUP_IMAGE_BATCH_SIZE = 25;
// Community Chat Message Images — Phase 3
const COMMUNITY_CHAT_MESSAGE_IMAGE_FOLDER =
  'gems-radio/community-chat/messages';
const COMMUNITY_CHAT_MESSAGE_IMAGE_MAX_BYTES =
  5 * 1024 * 1024;

// Đếm ký tự hiển thị (grapheme), để emoji ghép như 👨‍👩‍👧‍👦 không bị tính
// thành nhiều ký tự. Fallback Array.from cho runtime không có Intl.Segmenter.
function countCommunityChatCharacters(value) {
  const text = String(value ?? '');
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter('vi', { granularity: 'grapheme' });
    return Array.from(segmenter.segment(text)).length;
  }
  return Array.from(text).length;
}

function getTelegramDisplayName(user) {
  const fullName = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim();
  return fullName || (user?.username ? `@${user.username}` : 'Telegram user');
}

let isCleaningCommunityChat = false;

async function cleanupExpiredCommunityChatMessages() {
  if (isCleaningCommunityChat) return 0;
  isCleaningCommunityChat = true;

  try {
    // 1. Xóa ngay các tin nhắn hết hạn không đính kèm ảnh.
    const textOnlyResult = await pool.query(`
      DELETE FROM community_chat_messages
      WHERE expires_at <= CURRENT_TIMESTAMP
        AND (image_public_id IS NULL OR BTRIM(image_public_id) = '')
    `);

    let totalDeleted = textOnlyResult.rowCount || 0;
    let deletedImages = 0;

    // 2. Xử lý theo lô các tin nhắn hết hạn có ảnh đính kèm:
    //    Xóa file trên Cloudinary thành công ('ok' hoặc 'not found') rồi mới xóa bản ghi DB.
    //    Trong thời gian chờ retry (nếu mạng lỗi), tin hết hạn vẫn ẩn với user nhờ điều kiện expires_at > CURRENT_TIMESTAMP.
    const expiredImageRows = await pool.query(`
      SELECT id, BTRIM(image_public_id) AS "publicId"
      FROM community_chat_messages
      WHERE expires_at <= CURRENT_TIMESTAMP
        AND image_public_id IS NOT NULL
        AND BTRIM(image_public_id) <> ''
      ORDER BY expires_at ASC, id ASC
      LIMIT $1
    `, [COMMUNITY_CHAT_CLEANUP_IMAGE_BATCH_SIZE]);

    if (expiredImageRows.rowCount > 0) {
      const config = getCloudinaryConfig();
      const hasCloudinaryConfig = Boolean(
        config.cloudName && config.apiKey && config.apiSecret
      );
      const expectedPrefix = `${COMMUNITY_CHAT_MESSAGE_IMAGE_FOLDER}/`;
      const deletableIds = [];

      if (!hasCloudinaryConfig) {
        console.warn(
          `⚠️ Community Chat cleanup: thiếu cấu hình Cloudinary, xóa ${expiredImageRows.rowCount} bản ghi hết hạn khỏi DB mà không thể dọn ảnh.`
        );
        for (const row of expiredImageRows.rows) {
          deletableIds.push(String(row.id));
        }
      } else {
        for (const row of expiredImageRows.rows) {
          const publicId = String(row.publicId || '');

          // Chốt chặn an toàn: chỉ xóa đúng ảnh nằm trong thư mục tin nhắn Community Chat.
          if (!publicId.startsWith(expectedPrefix)) {
            console.warn(
              `⚠️ Community Chat cleanup: bỏ qua public_id ngoài thư mục tin nhắn (${publicId}), chỉ xóa bản ghi DB #${row.id}.`
            );
            deletableIds.push(String(row.id));
            continue;
          }

          try {
            await cloudinaryDestroyImage(publicId, config);
            deletableIds.push(String(row.id));
            deletedImages += 1;
          } catch (error) {
            console.warn(
              `⚠️ Community Chat cleanup: chưa thể xóa ảnh Cloudinary (${publicId}) của tin #${row.id}, sẽ thử lại ở chu kỳ sau:`,
              error.message
            );
          }
        }
      }

      if (deletableIds.length > 0) {
        const imageDeleteResult = await pool.query(`
          DELETE FROM community_chat_messages
          WHERE id = ANY($1::bigint[])
        `, [deletableIds]);
        totalDeleted += imageDeleteResult.rowCount || 0;
      }
    }

    if (totalDeleted > 0) {
      const imageNote = deletedImages > 0 ? ` (đã dọn ${deletedImages} ảnh Cloudinary)` : '';
      console.log(`🧹 Community Chat: đã xóa vật lý ${totalDeleted} tin nhắn hết hạn${imageNote}`);
    }

    return totalDeleted;
  } finally {
    isCleaningCommunityChat = false;
  }
}

// Chặn spam riêng cho chat: tối đa 5 tin / 10 giây / Telegram user.
const communityChatSendLimiter = rateLimit({
  windowMs: 10 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    getTelegramUserIdFromRequest(req) || ipKeyGenerator(req.ip),
  message: { success: false, message: 'Bạn gửi tin nhắn quá nhanh. Vui lòng thử lại sau.' }
});

// Cursor pagination: tải 30 tin nhắn mới nhất; beforeId lấy mốc ID của tin cũ nhất
// ở trang hiện tại. ID BIGSERIAL tạo thứ tự ổn định, không bị lệch bởi tin nhắn mới.
const COMMUNITY_CHAT_PAGE_SIZE = 30;

// ================= COMMUNITY CHAT BACKGROUND LIBRARY PHASE 1 =================
const COMMUNITY_CHAT_BACKGROUND_FOLDER = 'gems-radio/community-chat';
const COMMUNITY_CHAT_BACKGROUND_MAX_BYTES = 5 * 1024 * 1024;

// Community Chat Avatar Phase 1A
const COMMUNITY_CHAT_AVATAR_FOLDER =
  'gems-radio/community-chat/avatars';

const COMMUNITY_CHAT_AVATAR_MAX_BYTES =
  2 * 1024 * 1024;

const COMMUNITY_CHAT_AVATAR_CHECK_INTERVAL =
  24 * 60 * 60 * 1000;

function getCloudinaryConfig() {
  return {
    cloudName: String(process.env.CLOUDINARY_CLOUD_NAME || '').trim(),
    apiKey: String(process.env.CLOUDINARY_API_KEY || '').trim(),
    apiSecret: String(process.env.CLOUDINARY_API_SECRET || '').trim()
  };
}

function signCloudinaryParams(params, apiSecret) {
  const canonical = Object.keys(params).sort()
    .filter(key => params[key] !== undefined && params[key] !== null && params[key] !== '')
    .map(key => `${key}=${params[key]}`).join('&');
  return crypto.createHash('sha1').update(canonical + apiSecret).digest('hex');
}

function requireBackgroundOwner(req, res) {
  const auth = validateTelegramInitData(req.body?.initData || req.query?.initData || '');
  if (!auth.valid) {
    res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
    return null;
  }
  return getAdminRole(String(auth.user.id)).then(role => {
    if (role !== 'owner') {
      res.status(403).json({ success: false, message: 'Chỉ Owner mới có quyền quản lý hình nền Community Chat.' });
      return null;
    }
    return { user: auth.user, telegramId: String(auth.user.id) };
  });
}

async function requireBackgroundManager(req, res) {
  const auth = validateTelegramInitData(
    req.body?.initData || req.query?.initData || ''
  );

  if (!auth.valid) {
    res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
    return null;
  }

  const telegramId = String(auth.user.id);
  const role = await getAdminRole(telegramId);

  if (role !== 'owner' && role !== 'admin') {
    res.status(403).json({
      success: false,
      message: 'Bạn không có quyền quản lý hình nền Community Chat.'
    });
    return null;
  }

  return {
    user: auth.user,
    telegramId,
    role
  };
}

function cloudinaryDestroyImage(publicId, config) {
  return new Promise((resolve, reject) => {
    const timestamp = Math.floor(Date.now() / 1000);
    const params = { public_id: publicId, timestamp };
    const signature = signCloudinaryParams(params, config.apiSecret);
    const body = new URLSearchParams({ ...params, api_key: config.apiKey, signature }).toString();
    const request = https.request({
      hostname: 'api.cloudinary.com',
      path: `/v1_1/${encodeURIComponent(config.cloudName)}/image/destroy`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
        Authorization: `Basic ${Buffer.from(`${config.apiKey}:${config.apiSecret}`).toString('base64')}`
      }
    }, response => {
      let data = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { data += chunk; });
      response.on('end', () => {
        let parsed = {};
        try { parsed = JSON.parse(data || '{}'); } catch (_) {}
        if (response.statusCode >= 200 && response.statusCode < 300 && ['ok', 'not found'].includes(parsed.result)) {
          resolve(parsed);
        } else {
          reject(new Error(parsed.error?.message || `Cloudinary destroy failed (${response.statusCode})`));
        }
      });
    });
    request.on('error', reject);
    request.setTimeout(15000, () => request.destroy(new Error('Cloudinary request timeout')));
    request.end(body);
  });
}

function detectTelegramAvatarImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return null;
  }

  // JPEG
  if (
    buffer[0] === 0xFF &&
    buffer[1] === 0xD8 &&
    buffer[2] === 0xFF
  ) {
    return 'jpg';
  }

  // PNG
  if (
    buffer.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
    )
  ) {
    return 'png';
  }

  // WEBP
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }

  return null;
}

function downloadTelegramAvatar(filePath) {
  return new Promise((resolve, reject) => {
    if (!BOT_TOKEN || !filePath) {
      return reject(new Error('Thiếu Telegram Bot Token hoặc file path.'));
    }

    const encodedPath = String(filePath)
      .split('/')
      .map(segment => encodeURIComponent(segment))
      .join('/');

    const url =
      `https://api.telegram.org/file/bot${BOT_TOKEN}/${encodedPath}`;

    const request = https.get(url, response => {
      if (response.statusCode !== 200) {
        response.resume();
        return reject(
          new Error(`Telegram download failed (${response.statusCode})`)
        );
      }

      const chunks = [];
      let totalBytes = 0;

      response.on('data', chunk => {
        totalBytes += chunk.length;

        if (totalBytes > COMMUNITY_CHAT_AVATAR_MAX_BYTES) {
          request.destroy(
            new Error('Telegram avatar vượt quá giới hạn 2 MB.')
          );
          return;
        }

        chunks.push(chunk);
      });

      response.on('end', () => {
        const buffer = Buffer.concat(chunks);

        if (!detectTelegramAvatarImageType(buffer)) {
          return reject(
            new Error('Định dạng ảnh Telegram không được hỗ trợ.')
          );
        }

        resolve(buffer);
      });

      response.on('error', reject);
    });

    request.on('error', reject);

    request.setTimeout(15000, () => {
      request.destroy(new Error('Telegram avatar download timeout.'));
    });
  });
}

function cloudinaryUploadAvatar(buffer, publicId, config) {
  return new Promise((resolve, reject) => {
    if (!Buffer.isBuffer(buffer) || !publicId || !config?.cloudName) {
      return reject(new Error('Thông tin upload avatar không hợp lệ.'));
    }

    const imageType = detectTelegramAvatarImageType(buffer);

    if (!imageType) {
      return reject(new Error('Không nhận diện được định dạng avatar.'));
    }

    if (buffer.length > COMMUNITY_CHAT_AVATAR_MAX_BYTES) {
      return reject(new Error('Avatar vượt quá giới hạn 2 MB.'));
    }

    const timestamp = Math.floor(Date.now() / 1000);

    const params = {
      folder: COMMUNITY_CHAT_AVATAR_FOLDER,
      public_id: publicId,
      timestamp
    };

    const signature = signCloudinaryParams(
      params,
      config.apiSecret
    );

    const boundary =
      `----GEMSAvatar${crypto.randomBytes(16).toString('hex')}`;

    const fields = {
      api_key: config.apiKey,
      timestamp: String(timestamp),
      folder: COMMUNITY_CHAT_AVATAR_FOLDER,
      public_id: publicId,
      signature
    };

    const parts = [];

    for (const [key, value] of Object.entries(fields)) {
      parts.push(Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="${key}"\r\n\r\n` +
        `${value}\r\n`
      ));
    }

    parts.push(Buffer.from(
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="avatar.${imageType}"\r\n` +
      `Content-Type: image/${imageType === 'jpg' ? 'jpeg' : imageType}\r\n\r\n`
    ));

    parts.push(buffer);
    parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));

    const body = Buffer.concat(parts);

    const request = https.request({
      hostname: 'api.cloudinary.com',
      path: `/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`,
      method: 'POST',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': body.length
      }
    }, response => {
      let data = '';

      response.setEncoding('utf8');

      response.on('data', chunk => {
        data += chunk;
      });

      response.on('end', () => {
        let parsed = {};

        try {
          parsed = JSON.parse(data || '{}');
        } catch (_) {}

        if (
          response.statusCode >= 200 &&
          response.statusCode < 300 &&
          parsed.public_id
        ) {
          resolve({
            publicId: parsed.public_id,
            secureUrl: parsed.secure_url
          });
        } else {
          reject(new Error(
            parsed.error?.message ||
            `Cloudinary avatar upload failed (${response.statusCode})`
          ));
        }
      });
    });

    request.on('error', reject);

    request.setTimeout(20000, () => {
      request.destroy(new Error('Cloudinary avatar upload timeout.'));
    });

    request.end(body);
  });
}

async function getTelegramUserAvatar(telegramId) {
  if (!bot || !telegramId) {
    throw new Error('Telegram Bot chưa sẵn sàng.');
  }

  const result = await bot.telegram.getUserProfilePhotos(
    String(telegramId),
    0,
    1
  );

  const photos = result?.photos?.[0];

  if (!Array.isArray(photos) || photos.length === 0) {
    return null;
  }

  // Telegram trả về nhiều kích thước của cùng một ảnh.
  // Chọn ảnh có diện tích lớn nhất.
  const largestPhoto = photos.reduce((largest, current) => {
    const currentSize =
      (Number(current.width) || 0) *
      (Number(current.height) || 0);

    const largestSize =
      (Number(largest.width) || 0) *
      (Number(largest.height) || 0);

    return currentSize > largestSize ? current : largest;
  });

  const file = await bot.telegram.getFile(largestPhoto.file_id);

  if (!file?.file_path) {
    throw new Error('Telegram không trả về đường dẫn avatar.');
  }

  return {
    fileId: largestPhoto.file_id,
    fileUniqueId: largestPhoto.file_unique_id,
    filePath: file.file_path
  };
}

async function syncTelegramUserAvatar(telegramId) {
  if (!bot || !telegramId) return false;

  const userId = String(telegramId);
  const config = getCloudinaryConfig();
  const syncToken = crypto.randomUUID();

  if (!config.cloudName || !config.apiKey || !config.apiSecret) {
    throw new Error('Chưa cấu hình đầy đủ Cloudinary.');
  }

  // Claim đồng bộ riêng, không dùng avatar_checked_at làm khóa.
  // Claim hết hạn sau 5 phút để tránh khóa tài khoản vĩnh viễn.
  const claim = await pool.query(`
    UPDATE users
    SET
      avatar_sync_claimed_at = CURRENT_TIMESTAMP,
      avatar_sync_claim_token = $2
    WHERE telegram_id = $1
      AND (
        avatar_sync_claimed_at IS NULL
        OR avatar_sync_claimed_at <=
          CURRENT_TIMESTAMP - INTERVAL '5 minutes'
      )
      AND (
        avatar_checked_at IS NULL
        OR avatar_checked_at <=
          CURRENT_TIMESTAMP - INTERVAL '24 hours'
      )
    RETURNING
      avatar_file_id,
      avatar_file_unique_id,
      avatar_key
  `, [userId, syncToken]);

  if (claim.rowCount === 0) {
    return false;
  }

  const oldAvatar = claim.rows[0];

  try {

    // Lấy ảnh mới nhất từ Telegram.
    const telegramAvatar = await getTelegramUserAvatar(userId);

    // Telegram xác nhận người dùng không có ảnh đại diện.
    if (!telegramAvatar) {
      const updated = await pool.query(`
        UPDATE users
        SET
          avatar_file_id = NULL,
          avatar_file_unique_id = NULL,
          avatar_key = NULL,
          avatar_checked_at = CURRENT_TIMESTAMP,
          avatar_updated_at = CURRENT_TIMESTAMP,
          avatar_sync_claimed_at = NULL,
          avatar_sync_claim_token = NULL
        WHERE telegram_id = $1
          AND avatar_sync_claim_token = $2
      `, [userId, syncToken]);

      // Kiểm tra quyền sở hữu claim trước khi xóa ảnh cũ.
      if (updated.rowCount !== 1) {
        throw new Error(
          'Avatar sync claim đã hết hạn hoặc bị thay thế.'
        );
      }

      // Chỉ xóa ảnh cũ sau khi DB cập nhật thành công.
      if (oldAvatar.avatar_key) {
        try {
          await cloudinaryDestroyImage(oldAvatar.avatar_key, config);
        } catch (error) {
          console.warn(
            '⚠️ Không thể xóa avatar Cloudinary cũ:',
            error.message
          );
        }
      }

      return true;
    }

    // Ảnh không thay đổi: chỉ cập nhật file_id và thời gian kiểm tra.
    if (
      oldAvatar.avatar_file_unique_id &&
      oldAvatar.avatar_file_unique_id === telegramAvatar.fileUniqueId
    ) {
      const updated = await pool.query(`
        UPDATE users
        SET
          avatar_file_id = $2,
          avatar_checked_at = CURRENT_TIMESTAMP,
          avatar_sync_claimed_at = NULL,
          avatar_sync_claim_token = NULL
        WHERE telegram_id = $1
          AND avatar_sync_claim_token = $3
      `, [
        userId,
        telegramAvatar.fileId,
        syncToken
      ]);

      // Kiểm tra claim ngay sau UPDATE.
      if (updated.rowCount !== 1) {
        throw new Error(
          'Avatar sync claim đã hết hạn hoặc bị thay thế.'
        );
      }

      return true;
    }

    // Tải ảnh từ Telegram.
    const imageBuffer = await downloadTelegramAvatar(
      telegramAvatar.filePath
    );

    // Tạo public_id riêng, không chứa Telegram ID.
    const publicId =
      `avatar_${crypto.randomBytes(16).toString('hex')}`;

    // Upload ảnh mới lên Cloudinary.
    const uploaded = await cloudinaryUploadAvatar(
      imageBuffer,
      publicId,
      config
    );

    try {
      // Chỉ cập nhật DB sau khi upload thành công.
      const updated = await pool.query(`
        UPDATE users
        SET
          avatar_file_id = $2,
          avatar_file_unique_id = $3,
          avatar_key = $4,
          avatar_checked_at = CURRENT_TIMESTAMP,
          avatar_updated_at = CURRENT_TIMESTAMP,
          avatar_sync_claimed_at = NULL,
          avatar_sync_claim_token = NULL
        WHERE telegram_id = $1
          AND avatar_sync_claim_token = $5
      `, [
        userId,
        telegramAvatar.fileId,
        telegramAvatar.fileUniqueId || null,
        uploaded.publicId,
        syncToken
      ]);

      // KIỂM TRA NGAY SAU UPDATE.
      // Nếu mất claim, không được xóa avatar cũ.
      if (updated.rowCount !== 1) {
        throw new Error(
          'Avatar sync claim đã hết hạn hoặc bị thay thế.'
        );
      }
    } catch (error) {
      // DB lỗi hoặc mất claim: dọn ảnh mới vừa upload.
      try {
        await cloudinaryDestroyImage(uploaded.publicId, config);
      } catch (cleanupError) {
        console.warn(
          '⚠️ Không thể dọn avatar upload lỗi:',
          cleanupError.message
        );
      }

      throw error;
    }

    // DB đã lưu ảnh mới thành công, lúc này mới xóa ảnh cũ.
    if (
      oldAvatar.avatar_key &&
      oldAvatar.avatar_key !== uploaded.publicId
    ) {
      try {
        await cloudinaryDestroyImage(oldAvatar.avatar_key, config);
      } catch (error) {
        console.warn(
          '⚠️ Không thể xóa avatar Cloudinary cũ:',
          error.message
        );
      }
    }

    return true;

  } catch (error) {
    // Chỉ giải phóng claim nếu token vẫn thuộc tiến trình hiện tại.
    try {
      await pool.query(`
        UPDATE users
        SET
          avatar_sync_claimed_at = NULL,
          avatar_sync_claim_token = NULL
        WHERE telegram_id = $1
          AND avatar_sync_claim_token = $2
      `, [userId, syncToken]);
    } catch (releaseError) {
      console.error(
        '❌ Không thể giải phóng avatar sync claim:',
        releaseError.message
      );
    }

    console.error(
      `❌ Avatar sync thất bại cho Telegram ID ${userId}:`,
      error.message
    );

    throw error;
  }
}

// Read-only library/config is available to every authenticated Mini App user.
app.get('/api/community-chat/backgrounds', async (req, res) => {
  const auth = validateTelegramInitData(req.query?.initData || '');

  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: 'Xác thực Telegram thất bại.'
    });
  }

  const telegramId = String(auth.user.id);
  const role = await getAdminRole(telegramId);

  try {
    // Thành viên thông thường không được xem thư viện quản lý.
    if (role !== 'owner' && role !== 'admin') {
      return res.json({
        success: true,
        backgrounds: [],
        activeBackground: null
      });
    }

    // Owner xem toàn bộ thư viện.
    // Admin chỉ xem ảnh do chính mình tải lên.
    const result = await pool.query(`
    SELECT
      b.id,
      b.secure_url AS "secureUrl",
      b.format,
      b.bytes,
      b.width,
      b.height,
      b.created_at AS "createdAt",
      b.created_by AS "createdBy",

      COALESCE(
        NULLIF(
          BTRIM(CONCAT_WS(
            ' ',
            NULLIF(u.first_name, ''),
            NULLIF(u.last_name, '')
          )),
          ''
        ),
        CASE
          WHEN NULLIF(u.username, '') IS NOT NULL
          THEN '@' || u.username
        END,
        b.created_by
      ) AS "createdByName",

      u.username AS "createdByUsername",

      COALESCE(s.background_id = b.id, FALSE) AS "isActive"

    FROM community_chat_backgrounds b

    LEFT JOIN community_chat_background_user_state s
      ON s.telegram_id = $1

    LEFT JOIN users u
      ON u.telegram_id = b.created_by

    WHERE ($2 = 'owner' OR b.created_by = $1)

    ORDER BY b.created_at DESC, b.id DESC
    `, [telegramId, role]);

    // Trạng thái ảnh nền riêng của tài khoản đang đăng nhập.

    const active = await pool.query(`
      SELECT
        b.id,
        b.secure_url AS "secureUrl",
        b.format,
        b.width,
        b.height
      FROM community_chat_background_user_state s
      LEFT JOIN community_chat_backgrounds b
        ON b.id = s.background_id
      WHERE s.telegram_id = $1
        AND (
          $2 = 'owner'
          OR b.created_by = $1
          OR b.id IS NULL
        )
    `, [telegramId, role]);

    return res.json({
      success: true,
      backgrounds: result.rows,
      activeBackground: active.rows[0]?.id
        ? active.rows[0]
        : null
    });

  } catch (error) {
    console.error('❌ Community Chat background list error:', error);

    return res.status(500).json({
      success: false,
      message: 'Không thể tải thư viện hình nền.'
    });
  }
});

// Owner requests a short-lived upload signature; the browser uploads directly to Cloudinary.
app.post('/api/community-chat/backgrounds/upload-signature', async (req, res) => {
  const manager = await requireBackgroundManager(req, res);
  if (!manager) return;
  const config = getCloudinaryConfig();
  if (!config.cloudName || !config.apiKey || !config.apiSecret) {
    return res.status(503).json({ success: false, message: 'Chưa cấu hình Cloudinary: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET.' });
  }
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { folder: COMMUNITY_CHAT_BACKGROUND_FOLDER, timestamp };
  return res.json({
    success: true,
    cloudName: config.cloudName,
    apiKey: config.apiKey,
    timestamp,
    folder: COMMUNITY_CHAT_BACKGROUND_FOLDER,
    signature: signCloudinaryParams(params, config.apiSecret),
    maxBytes: COMMUNITY_CHAT_BACKGROUND_MAX_BYTES,
    allowedFormats: ['jpg', 'jpeg', 'png', 'webp']
  });
});

// Register metadata only after Cloudinary confirms the direct upload succeeded.

// Register metadata only after Cloudinary confirms the direct upload succeeded.
app.post('/api/community-chat/backgrounds', async (req, res) => {
  const manager = await requireBackgroundManager(req, res);
  if (!manager) return;

  const config = getCloudinaryConfig();

  if (!config.cloudName || !config.apiKey || !config.apiSecret) {
    return res.status(503).json({
      success: false,
      message: 'Cloudinary chưa được cấu hình.'
    });
  }

  const body = req.body || {};
  const publicId = String(body.publicId || '').trim();
  const secureUrl = String(body.secureUrl || '').trim();
  const format = String(body.format || '').toLowerCase();
  const bytes = Number(body.bytes);
  const width = Number(body.width);
  const height = Number(body.height);

  let parsedUrl;

  try {
    parsedUrl = new URL(secureUrl);
  } catch (_) {}

  const expectedPrefix =
    `https://res.cloudinary.com/${config.cloudName}/image/upload/`;

  if (
    !publicId.startsWith(`${COMMUNITY_CHAT_BACKGROUND_FOLDER}/`) ||
    !parsedUrl ||
    parsedUrl.protocol !== 'https:' ||
    !secureUrl.startsWith(expectedPrefix) ||
    !['jpg', 'jpeg', 'png', 'webp'].includes(format) ||
    !Number.isSafeInteger(bytes) ||
    bytes < 1 ||
    bytes > COMMUNITY_CHAT_BACKGROUND_MAX_BYTES ||
    !Number.isSafeInteger(width) ||
    width < 1 ||
    !Number.isSafeInteger(height) ||
    height < 1
  ) {
    return res.status(400).json({
      success: false,
      message: 'Thông tin hình ảnh không hợp lệ hoặc vượt giới hạn 5 MB.'
    });
  }

  try {
    const result = await pool.query(`
      INSERT INTO community_chat_backgrounds
        (public_id, secure_url, format, bytes, width, height, created_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (public_id) DO NOTHING
      RETURNING
        id,
        public_id AS "publicId",
        secure_url AS "secureUrl",
        format,
        bytes,
        width,
        height,
        created_at AS "createdAt"
    `, [
      publicId,
      secureUrl,
      format,
      bytes,
      width,
      height,
      manager.telegramId
    ]);

    if (!result.rowCount) {
      return res.status(409).json({
        success: false,
        message: 'Hình nền này đã tồn tại trong thư viện.'
      });
    }

    return res.status(201).json({
      success: true,
      background: result.rows[0]
    });

  } catch (error) {
    console.error(
      '❌ Community Chat background register error:',
      error
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể lưu hình nền vào thư viện.'
    });
  }
});

app.put('/api/community-chat/backgrounds/:id/active', async (req, res) => {
  const manager = await requireBackgroundManager(req, res);
  if (!manager) return;

  const id = String(req.params.id || '');

  if (!/^\d{1,18}$/.test(id)) {
    return res.status(400).json({
      success: false,
      message: 'ID hình nền không hợp lệ.'
    });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Kiểm tra ảnh và người đã tải ảnh lên.
    const found = await client.query(`
      SELECT id, created_by
      FROM community_chat_backgrounds
      WHERE id = $1
    `, [id]);

    if (!found.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy hình nền.'
      });
    }

    // Admin chỉ được áp dụng ảnh do chính mình tải lên.
    if (
      manager.role === 'admin' &&
      String(found.rows[0].created_by) !== manager.telegramId
    ) {
      await client.query('ROLLBACK');
      return res.status(403).json({
        success: false,
        message: 'Bạn chỉ có thể áp dụng hình nền do chính mình tải lên.'
      });
    }

    // Lưu hình nền riêng cho tài khoản hiện tại.
    await client.query(`
      INSERT INTO community_chat_background_user_state
        (telegram_id, background_id, updated_at)
      VALUES ($1, $2, CURRENT_TIMESTAMP)
      ON CONFLICT (telegram_id)
      DO UPDATE SET
        background_id = EXCLUDED.background_id,
        updated_at = CURRENT_TIMESTAMP
    `, [manager.telegramId, id]);

    const selected = await client.query(`
      SELECT id, secure_url AS "secureUrl", format, width, height
      FROM community_chat_backgrounds
      WHERE id = $1
    `, [id]);

    await client.query('COMMIT');

    const payload = {
      background: selected.rows[0]
    };

    // Chỉ cập nhật giao diện của tài khoản đang thao tác.
    io.to(`myplaylist:${manager.telegramId}`).emit(
      'communityChatBackgroundUpdated',
      payload
    );

    return res.json({
      success: true,
      ...payload
    });

  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}

    console.error('❌ Community Chat background activate error:', error);

    return res.status(500).json({
      success: false,
      message: 'Không thể áp dụng hình nền.'
    });

  } finally {
    client.release();
  }
});

app.post('/api/community-chat/backgrounds/reset', async (req, res) => {
  const manager = await requireBackgroundManager(req, res);
  if (!manager) return;

  try {
    // Chỉ đặt lại hình nền của tài khoản đang thao tác.
    await pool.query(`
      INSERT INTO community_chat_background_user_state
        (telegram_id, background_id, updated_at)
      VALUES ($1, NULL, CURRENT_TIMESTAMP)
      ON CONFLICT (telegram_id)
      DO UPDATE SET
        background_id = NULL,
        updated_at = CURRENT_TIMESTAMP
    `, [manager.telegramId]);

    // Chỉ thông báo cho tài khoản hiện tại.
    io.to(`myplaylist:${manager.telegramId}`).emit(
      'communityChatBackgroundUpdated',
      { background: null }
    );

    return res.json({
      success: true,
      background: null
    });

  } catch (error) {
    console.error(
      '❌ Community Chat background reset error:',
      error
    );

    return res.status(500).json({
      success: false,
      message: 'Không thể khôi phục hình nền mặc định.'
    });
  }
});


app.delete('/api/community-chat/backgrounds/:id', async (req, res) => {
  const manager = await requireBackgroundManager(req, res);
  if (!manager) return;

  const id = String(req.params.id || '');

  if (!/^\d{1,18}$/.test(id)) {
    return res.status(400).json({
      success: false,
      message: 'ID hình nền không hợp lệ.'
    });
  }

  const config = getCloudinaryConfig();

  if (!config.cloudName || !config.apiKey || !config.apiSecret) {
    return res.status(503).json({
      success: false,
      message: 'Cloudinary chưa được cấu hình.'
    });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Lấy thông tin ảnh và khóa bản ghi trong lúc xử lý.
    const found = await client.query(`
      SELECT id, public_id, created_by
      FROM community_chat_backgrounds
      WHERE id = $1
      FOR UPDATE
    `, [id]);

    if (!found.rowCount) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy hình nền.'
      });
    }

    const background = found.rows[0];

    // Admin chỉ được xóa ảnh do chính mình tải lên.
    if (
      manager.role === 'admin' &&
      String(background.created_by) !== manager.telegramId
    ) {
      await client.query('ROLLBACK');

      return res.status(403).json({
        success: false,
        message: 'Bạn chỉ có thể xóa hình nền do chính mình tải lên.'
      });
    }

    // Lấy danh sách tài khoản đang sử dụng hình nền này.
    const affectedUsers = await client.query(`
      SELECT telegram_id
      FROM community_chat_background_user_state
      WHERE background_id = $1
      FOR UPDATE
    `, [id]);

    // Xóa ảnh khỏi Cloudinary.
    await cloudinaryDestroyImage(background.public_id, config);

    // Xóa bản ghi hình nền.
    // FK ON DELETE SET NULL sẽ tự động đưa các tài khoản
    // đang sử dụng ảnh này về hình nền mặc định.
    await client.query(`
      DELETE FROM community_chat_backgrounds
      WHERE id = $1
    `, [id]);

    await client.query('COMMIT');

    // Chỉ cập nhật giao diện của những tài khoản bị ảnh hưởng.
    for (const user of affectedUsers.rows) {
      io.to(`myplaylist:${String(user.telegram_id)}`).emit(
        'communityChatBackgroundUpdated',
        { background: null }
      );
    }

    return res.json({
      success: true,
      deletedId: id,
      affectedUsers: affectedUsers.rowCount
    });

  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}

    console.error(
      '❌ Community Chat background delete error:',
      error
    );

    return res.status(502).json({
      success: false,
      message: 'Không thể xóa hình nền khỏi kho lưu trữ.'
    });

  } finally {
    client.release();
  }
});

// Community Chat Message Images — Phase 3
// Cấp chữ ký upload cho thành viên đã xác thực Telegram.
app.post('/api/community-chat/messages/image-upload-signature', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');

  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
  }

  const config = getCloudinaryConfig();

  if (!config.cloudName || !config.apiKey || !config.apiSecret) {
    return res.status(503).json({
      success: false,
      message: 'Cloudinary chưa được cấu hình đầy đủ.'
    });
  }

  try {
    const timestamp = Math.floor(Date.now() / 1000);

    // Tên file ngẫu nhiên do server tạo, không nhận public_id từ client.
    const fileName = crypto.randomBytes(16).toString('hex');

    const params = {
      folder: COMMUNITY_CHAT_MESSAGE_IMAGE_FOLDER,
      public_id: fileName,
      timestamp
    };

    const signature = signCloudinaryParams(params, config.apiSecret);

    return res.json({
      success: true,
      cloudName: config.cloudName,
      apiKey: config.apiKey,
      timestamp,
      folder: COMMUNITY_CHAT_MESSAGE_IMAGE_FOLDER,
      uploadFileName: fileName,
      expectedPublicId: `${COMMUNITY_CHAT_MESSAGE_IMAGE_FOLDER}/${fileName}`,
      signature,
      maxBytes: COMMUNITY_CHAT_MESSAGE_IMAGE_MAX_BYTES,
      allowedFormats: ['webp']
    });
  } catch (error) {
    console.error('❌ Community Chat image signature error:', error);

    return res.status(500).json({
      success: false,
      message: 'Không thể tạo chữ ký tải ảnh.'
    });
  }
});

app.get('/api/community-chat/messages', async (req, res) => {
  const auth = validateTelegramInitData(req.query?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
  }

  const beforeId = req.query?.beforeId == null || req.query.beforeId === ''
    ? null
    : String(req.query.beforeId);
  if (beforeId !== null && !/^\d{1,18}$/.test(beforeId)) {
    return res.status(400).json({ success: false, message: 'Mốc tải tin nhắn cũ không hợp lệ.' });
  }

  try {
    const viewerId = String(auth.user.id);
    // Lấy dư một dòng để xác định còn trang cũ hơn hay không.
    // Truy vấn DESC lấy đúng trang gần cursor nhất; kết quả được đảo ASC để UI hiển thị.
    const result = await pool.query(`
      SELECT * FROM (
        SELECT
          m.id,
          m.telegram_id AS "telegramId",
          m.sender_name AS "senderName",
          u.avatar_key AS "avatarKey",
          m.message,
          m.image_secure_url AS "imageSecureUrl",
          m.image_public_id AS "imagePublicId",
          m.image_format AS "imageFormat",
          m.image_bytes AS "imageBytes",
          m.image_width AS "imageWidth",
          m.image_height AS "imageHeight",
          m.created_at AS "createdAt",
          m.edited_at AS "editedAt",
          m.is_emphasized AS "isEmphasized",
          m.reply_to_message_id AS "replyToMessageId",
          m.reply_to_sender_name AS "replyToSenderName",
          m.reply_to_message AS "replyToMessage",
          EXISTS (
            SELECT 1 FROM community_chat_message_reads r
            WHERE r.message_id = m.id AND r.telegram_id <> $1
          ) AS "hasBeenRead",


        -- Danh sách người reaction theo từng emoji.
        COALESCE((
          SELECT json_agg(
            json_build_object(
              'emoji', reaction_users.emoji,
              'users', reaction_users.users
            )
            ORDER BY reaction_users.emoji ASC
          )
          FROM (
            SELECT
              r.emoji,
              json_agg(
                json_build_object(
                  'displayName',
                  COALESCE(
                    NULLIF(
                      TRIM(CONCAT_WS(' ', ru.first_name, ru.last_name)),
                      ''
                    ),
                    NULLIF(ru.username, ''),
                    'Người dùng'
                  ),
                   'avatarKey', ru.avatar_key
                )
                ORDER BY r.updated_at ASC, r.telegram_id ASC
              ) AS users
            FROM community_chat_message_reactions r
            LEFT JOIN users ru
              ON ru.telegram_id = r.telegram_id
            WHERE r.message_id = m.id
            GROUP BY r.emoji
          ) reaction_users
        ), '[]'::json) AS reactions,


          -- Emoji mà người dùng đang đăng nhập đã chọn.
          (
            SELECT r.emoji
            FROM community_chat_message_reactions r
            WHERE r.message_id = m.id
              AND r.telegram_id = $1
            LIMIT 1
          ) AS "myReaction"
          FROM community_chat_messages m
          LEFT JOIN users u
            ON u.telegram_id = m.telegram_id
          WHERE m.expires_at > CURRENT_TIMESTAMP
          AND ($2::bigint IS NULL OR m.id < $2::bigint)
        ORDER BY m.id DESC
        LIMIT $3
      ) page
      ORDER BY page.id ASC
    `, [viewerId, beforeId, COMMUNITY_CHAT_PAGE_SIZE + 1]);

    const hasMore = result.rows.length > COMMUNITY_CHAT_PAGE_SIZE;
    const pageRows = hasMore
      ? result.rows.slice(result.rows.length - COMMUNITY_CHAT_PAGE_SIZE)
      : result.rows;
    // Telegram ID chỉ dùng nội bộ để tính quyền sở hữu, không trả ra client.
    const cloudinaryConfig = getCloudinaryConfig();

    const messages = pageRows.map(({
      telegramId: ownerId,
      avatarKey,
      reactions,
      replyToMessageId,
      replyToSenderName,
      replyToMessage,
      ...message
    }) => ({
      ...message,

      // Avatar người gửi tin nhắn.
      avatarUrl: avatarKey && cloudinaryConfig.cloudName
        ? `https://res.cloudinary.com/${cloudinaryConfig.cloudName}/image/upload/${avatarKey}`
        : null,

      // Danh sách người reaction, không có số lượt.
      reactions: (Array.isArray(reactions) ? reactions : []).map(reaction => ({
        emoji: reaction.emoji,
        users: (Array.isArray(reaction.users) ? reaction.users : []).map(user => ({
          displayName: user.displayName || 'Người dùng',
          avatarUrl: user.avatarKey && cloudinaryConfig.cloudName
            ? `https://res.cloudinary.com/${cloudinaryConfig.cloudName}/image/upload/${user.avatarKey}`
            : null
        }))
      })),

      isOwn: String(ownerId) === viewerId,

      replyTo: replyToMessageId ? {
        id: String(replyToMessageId),
        senderName: replyToSenderName || 'Tin nhắn đã hết hạn',
        message: replyToMessage || ''
      } : null
    }));

    const nextCursor = messages.length
      ? { beforeId: String(messages[0].id) }
      : null;
    return res.json({
      success: true,
      messages,
      hasMore,
      nextCursor,
      pageSize: COMMUNITY_CHAT_PAGE_SIZE
    });
  } catch (error) {
    console.error('❌ Community Chat load error:', error);
    return res.status(500).json({ success: false, message: 'Không thể tải tin nhắn chat.' });
  }
});

app.post('/api/community-chat/messages', communityChatSendLimiter, async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
  }

const message = String(req.body?.message ?? '').trim();
const characterCount = countCommunityChatCharacters(message);

// Metadata ảnh do frontend gửi sau khi upload Cloudinary thành công.
const imageInput = req.body?.image;

if (
  imageInput != null &&
  (typeof imageInput !== 'object' || Array.isArray(imageInput))
) {
  return res.status(400).json({
    success: false,
    message: 'Thông tin ảnh không hợp lệ.'
  });
}

let imageData = null;

if (imageInput != null) {
  const cloudinaryConfig = getCloudinaryConfig();

  const publicId = String(imageInput.publicId || '').trim();
  const secureUrl = String(imageInput.secureUrl || '').trim();
  const format = String(imageInput.format || '').toLowerCase();

  const bytes = Number(imageInput.bytes);
  const width = Number(imageInput.width);
  const height = Number(imageInput.height);

  const expectedFolder = `${COMMUNITY_CHAT_MESSAGE_IMAGE_FOLDER}/`;

  const validPublicId =
    publicId.startsWith(expectedFolder) &&
    /^[a-f0-9]{32}$/.test(publicId.slice(expectedFolder.length));

  let parsedImageUrl = null;

  try {
    parsedImageUrl = new URL(secureUrl);
  } catch (_) {}

  const validUrl =
    Boolean(cloudinaryConfig.cloudName) &&
    parsedImageUrl !== null &&
    parsedImageUrl.protocol === 'https:' &&
    parsedImageUrl.hostname === 'res.cloudinary.com' &&
    parsedImageUrl.pathname.includes(
      `/${cloudinaryConfig.cloudName}/image/upload/`
    ) &&
    parsedImageUrl.pathname.endsWith(`/${publicId}.webp`);

  const validMetadata =
    format === 'webp' &&
    Number.isSafeInteger(bytes) &&
    bytes > 0 &&
    bytes <= COMMUNITY_CHAT_MESSAGE_IMAGE_MAX_BYTES &&
    Number.isSafeInteger(width) &&
    width > 0 &&
    width <= 1200 &&
    Number.isSafeInteger(height) &&
    height > 0;

  if (!validPublicId || !validUrl || !validMetadata) {
    return res.status(400).json({
      success: false,
      message: 'Thông tin ảnh không hợp lệ.'
    });
  }

  imageData = {
    secureUrl,
    publicId,
    format,
    bytes,
    width,
    height
  };
}

// Chỉ từ chối tin nhắn rỗng khi không có ảnh đính kèm.
if (!message && !imageData) {
  return res.status(400).json({
    success: false,
    message: 'Tin nhắn không được để trống.'
  });
}

if (characterCount > 100) {
  return res.status(400).json({
    success: false,
    message: 'Tin nhắn tối đa 100 ký tự.',
    characterCount
  });
}

  const telegramId = String(auth.user.id);
  const senderName = getTelegramDisplayName(auth.user);
  // Community Chat Avatar Phase 1B.1:
  // Lấy avatar hiện tại của người gửi từ users.
  const avatarResult = await pool.query(`
    SELECT avatar_key
    FROM users
    WHERE telegram_id = $1
    LIMIT 1
  `, [telegramId]);

  const avatarKey = avatarResult.rows[0]?.avatar_key || null;
  const cloudinaryConfig = getCloudinaryConfig();

  const avatarUrl = avatarKey && cloudinaryConfig.cloudName
    ? `https://res.cloudinary.com/${cloudinaryConfig.cloudName}/image/upload/${avatarKey}`
    : null;
  const replyToMessageId = req.body?.replyToMessageId ? String(req.body.replyToMessageId) : null;
  if (replyToMessageId && !/^\d{1,18}$/.test(replyToMessageId)) {
    return res.status(400).json({ success: false, message: 'Tin nhắn được trích dẫn không hợp lệ.' });
  }

  try {
    let replySnapshot = { senderName: null, message: null };
    if (replyToMessageId) {
      const parent = await pool.query(`
        SELECT sender_name AS "senderName", message
        FROM community_chat_messages
        WHERE id = $1 AND expires_at > CURRENT_TIMESTAMP
      `, [replyToMessageId]);
      if (!parent.rowCount) {
        return res.status(400).json({ success: false, message: 'Tin nhắn được trích dẫn không còn tồn tại.' });
      }
      replySnapshot = parent.rows[0];
    }

    const result = await pool.query(`
      INSERT INTO community_chat_messages (
        telegram_id,
        sender_name,
        message,
        expires_at,
        reply_to_message_id,
        reply_to_sender_name,
        reply_to_message,
        image_secure_url,
        image_public_id,
        image_format,
        image_bytes,
        image_width,
        image_height
      )
      VALUES (
        $1, $2, $3,
        CURRENT_TIMESTAMP + ($4 * INTERVAL '1 hour'),
        $5, $6, $7,
        $8, $9, $10, $11, $12, $13
      )
      RETURNING
        id,
        telegram_id AS "telegramId",
        sender_name AS "senderName",
        message,
        created_at AS "createdAt",
        expires_at AS "expiresAt",
        edited_at AS "editedAt",
        is_emphasized AS "isEmphasized",
        reply_to_message_id AS "replyToMessageId",
        reply_to_sender_name AS "replyToSenderName",
        reply_to_message AS "replyToMessage",
        image_secure_url AS "imageSecureUrl",
        image_public_id AS "imagePublicId",
        image_format AS "imageFormat",
        image_bytes AS "imageBytes",
        image_width AS "imageWidth",
        image_height AS "imageHeight"
    `, [
      telegramId,
      senderName,
      message,
      COMMUNITY_CHAT_RETENTION_HOURS,
      replyToMessageId,
      replySnapshot.senderName,
      replySnapshot.message,
      imageData?.secureUrl || null,
      imageData?.publicId || null,
      imageData?.format || null,
      imageData?.bytes || null,
      imageData?.width || null,
      imageData?.height || null
    ]);

    const savedMessage = result.rows[0];
    const { telegramId: ownerId, replyToMessageId: parentId, replyToSenderName, replyToMessage, ...publicMessage } = savedMessage;
    const payload = {
      ...publicMessage,
      avatarUrl,
      replyTo: parentId ? {
        id: String(parentId),
        senderName: replyToSenderName,
        message: replyToMessage
      } : null,
      hasBeenRead: false
    };
    io.to(COMMUNITY_CHAT_ROOM)
      .except(`myplaylist:${telegramId}`)
      .emit('communityChatMessage', payload);
    io.to(`myplaylist:${telegramId}`).emit('communityChatMessage', { ...payload, isOwn: true });
    return res.status(201).json({
      success: true,
      message: { ...payload, isOwn: String(ownerId) === telegramId }
    });
  } catch (error) {
    console.error('❌ Community Chat send error:', error);
    return res.status(500).json({ success: false, message: 'Không thể gửi tin nhắn.' });
  }
});

// Chỉ chủ sở hữu của tin nhắn mới được phép chỉnh sửa nội dung.
app.put('/api/community-chat/messages/:id', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) return res.status(401).json({ success: false, message: 'Xác thực Telegram thất bại.' });
  const messageId = String(req.params.id || '');
  const message = String(req.body?.message ?? '').trim();
  if (!/^\d{1,18}$/.test(messageId)) return res.status(400).json({ success: false, message: 'ID tin nhắn không hợp lệ.' });
  if (!message) return res.status(400).json({ success: false, message: 'Tin nhắn không được để trống.' });
  const characterCount = countCommunityChatCharacters(message);
  if (characterCount > 100) return res.status(400).json({ success: false, message: 'Tin nhắn tối đa 100 ký tự.', characterCount });

  const telegramId = String(auth.user.id);
  try {
    const result = await pool.query(`
      UPDATE community_chat_messages
      SET message = $3, edited_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND telegram_id = $2 AND expires_at > CURRENT_TIMESTAMP
      RETURNING id, sender_name AS "senderName", message, edited_at AS "editedAt", is_emphasized AS "isEmphasized"
    `, [messageId, telegramId, message]);
    if (!result.rowCount) return res.status(404).json({ success: false, message: 'Không tìm thấy tin nhắn hoặc bạn không có quyền chỉnh sửa.' });
    const updated = result.rows[0];
    io.to(COMMUNITY_CHAT_ROOM).emit('communityChatMessageEdited', updated);
    return res.json({ success: true, message: { ...updated, isOwn: true } });
  } catch (error) {
    console.error('❌ Community Chat edit error:', error);
    return res.status(500).json({ success: false, message: 'Không thể chỉnh sửa tin nhắn.' });
  }
});

// Mọi thành viên đã xác thực đều có thể bật/tắt nhấn mạnh cho bất kỳ tin nhắn nào.
app.put('/api/community-chat/messages/:id/emphasis', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) return res.status(401).json({ success: false, message: 'Xác thực Telegram thất bại.' });
  const messageId = String(req.params.id || '');
  if (!/^\d{1,18}$/.test(messageId) || typeof req.body?.isEmphasized !== 'boolean') {
    return res.status(400).json({ success: false, message: 'Dữ liệu nhấn mạnh không hợp lệ.' });
  }
  try {
    const result = await pool.query(`
      UPDATE community_chat_messages
      SET is_emphasized = $2
      WHERE id = $1 AND expires_at > CURRENT_TIMESTAMP
      RETURNING id, is_emphasized AS "isEmphasized"
    `, [messageId, req.body.isEmphasized]);
    if (!result.rowCount) return res.status(404).json({ success: false, message: 'Tin nhắn không còn tồn tại.' });
    const updated = result.rows[0];
    io.to(COMMUNITY_CHAT_ROOM).emit('communityChatMessageEmphasis', updated);
    return res.json({ success: true, message: updated });
  } catch (error) {
    console.error('❌ Community Chat emphasis error:', error);
    return res.status(500).json({ success: false, message: 'Không thể cập nhật trạng thái nhấn mạnh.' });
  }
});

// Đánh dấu hàng loạt tin nhắn đã xem; danh tính luôn lấy từ initData.
app.post('/api/community-chat/messages/read', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) return res.status(401).json({ success: false, message: 'Xác thực Telegram thất bại.' });
  const ids = Array.isArray(req.body?.messageIds) ? req.body.messageIds.slice(0, 100).map(String) : [];
  if (!ids.length || ids.some(id => !/^\d{1,18}$/.test(id))) {
    return res.status(400).json({ success: false, message: 'Danh sách tin nhắn không hợp lệ.' });
  }
  const telegramId = String(auth.user.id);
  try {
    const result = await pool.query(`
      INSERT INTO community_chat_message_reads (message_id, telegram_id)
      SELECT m.id, $2
      FROM community_chat_messages m
      WHERE m.id = ANY($1::bigint[])
        AND m.telegram_id <> $2
        AND m.expires_at > CURRENT_TIMESTAMP
      ON CONFLICT (message_id, telegram_id) DO NOTHING
      RETURNING message_id AS "messageId"
    `, [ids, telegramId]);

    if (result.rowCount) {
      const ownerRows = await pool.query(`
        SELECT DISTINCT m.telegram_id AS "ownerId", m.id AS "messageId"
        FROM community_chat_messages m
        WHERE m.id = ANY($1::bigint[])
          AND EXISTS (SELECT 1 FROM community_chat_message_reads r WHERE r.message_id = m.id AND r.telegram_id = $2)
      `, [result.rows.map(row => row.messageId), telegramId]);
      for (const row of ownerRows.rows) {
        io.to(`myplaylist:${row.ownerId}`).emit('communityChatReadReceipt', {
          messageId: String(row.messageId), hasBeenRead: true
        });
      }
    }
    return res.json({ success: true, marked: result.rowCount });
  } catch (error) {
    console.error('❌ Community Chat read receipt error:', error);
    return res.status(500).json({ success: false, message: 'Không thể cập nhật trạng thái đã xem.' });
  }
});

// ==================== COMMUNITY CHAT REACTION API — PHASE 1B.2 ====================
// Mỗi người chỉ có một reaction trên mỗi tin nhắn.
// Chọn lại emoji hiện tại = gỡ reaction.
// Chọn emoji khác = thay thế reaction cũ.
// Danh tính luôn lấy từ initData đã xác minh.

app.put('/api/community-chat/messages/:id/reaction', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');

  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: 'Xác thực Telegram thất bại.'
    });
  }

  const messageId = String(req.params.id || '');
  const emoji = typeof req.body?.emoji === 'string'
    ? req.body.emoji
    : '';

  const ALLOWED_REACTION_EMOJIS = [
    '👍', '❤️', '😂', '😮', '😢', '🔥',
    '👏', '🎉', '😍', '🥰', '🤣', '💯',
    '🙏', '🤔', '😎', '🥳', '😭', '✨'
  ];

  if (!/^\d{1,18}$/.test(messageId)) {
    return res.status(400).json({
      success: false,
      message: 'ID tin nhắn không hợp lệ.'
    });
  }

  if (!ALLOWED_REACTION_EMOJIS.includes(emoji)) {
    return res.status(400).json({
      success: false,
      message: 'Emoji reaction không hợp lệ.'
    });
  }

  const telegramId = String(auth.user.id);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Khóa tin nhắn trong transaction để tránh xử lý reaction
    // đồng thời trên một tin nhắn đã hết hạn hoặc bị xóa.
    const messageResult = await client.query(`
      SELECT id
      FROM community_chat_messages
      WHERE id = $1
        AND expires_at > CURRENT_TIMESTAMP
      FOR UPDATE
    `, [messageId]);

    if (!messageResult.rowCount) {
      await client.query('ROLLBACK');

      return res.status(404).json({
        success: false,
        message: 'Tin nhắn không còn tồn tại.'
      });
    }

    // Kiểm tra reaction hiện tại của người dùng.
    const existingResult = await client.query(`
      SELECT emoji
      FROM community_chat_message_reactions
      WHERE message_id = $1
        AND telegram_id = $2
      FOR UPDATE
    `, [messageId, telegramId]);

    const existingEmoji = existingResult.rows[0]?.emoji || null;

    let action;

    if (existingEmoji === emoji) {
      // Chọn lại emoji đang dùng: gỡ reaction.
      await client.query(`
        DELETE FROM community_chat_message_reactions
        WHERE message_id = $1
          AND telegram_id = $2
      `, [messageId, telegramId]);

      action = 'removed';
    } else {
      // Chưa có reaction: thêm mới.
      // Đã có reaction khác: thay thế emoji cũ.
      await client.query(`
        INSERT INTO community_chat_message_reactions (
          message_id,
          telegram_id,
          emoji
        )
        VALUES ($1, $2, $3)
        ON CONFLICT (message_id, telegram_id)
        DO UPDATE SET
          emoji = EXCLUDED.emoji,
          updated_at = CURRENT_TIMESTAMP
      `, [messageId, telegramId, emoji]);

      action = existingEmoji ? 'changed' : 'added';
    }

// Community Chat Avatar Phase 1B.2:
// Lấy danh sách người reaction theo từng emoji, không lấy số lượt.
const cloudinaryConfig = getCloudinaryConfig();

const reactionsResult = await client.query(`
  SELECT
    r.emoji,
    json_agg(
      json_build_object(
        'displayName',
        COALESCE(
          NULLIF(
            TRIM(CONCAT_WS(' ', u.first_name, u.last_name)),
            ''
          ),
          NULLIF(u.username, ''),
          'Người dùng'
        ),
        'avatarUrl',
        CASE
          WHEN u.avatar_key IS NOT NULL AND $2 <> ''
          THEN
            'https://res.cloudinary.com/' || $2 ||
            '/image/upload/' || u.avatar_key
          ELSE NULL
        END
      )
      ORDER BY r.updated_at ASC, r.telegram_id ASC
    ) AS users
  FROM community_chat_message_reactions r
  LEFT JOIN users u
    ON u.telegram_id = r.telegram_id
  WHERE r.message_id = $1
  GROUP BY r.emoji
  ORDER BY r.emoji ASC
`, [messageId, cloudinaryConfig.cloudName || '']);

    // Lấy emoji hiện tại của người đang đăng nhập.
    const myReactionResult = await client.query(`
      SELECT emoji
      FROM community_chat_message_reactions
      WHERE message_id = $1
        AND telegram_id = $2
      LIMIT 1
    `, [messageId, telegramId]);
  
    await client.query('COMMIT');

    // Phase 1C.1: Phát reaction tổng hợp tới toàn bộ Community Chat.
    // Chỉ phát sau khi PostgreSQL COMMIT thành công.
    const reactions = reactionsResult.rows;
    const myReaction = myReactionResult.rows[0]?.emoji || null;

    io.to(COMMUNITY_CHAT_ROOM).emit('communityChatReactionUpdated', {
      messageId,
      reactions
    });

    // Đồng bộ trạng thái reaction cá nhân tới tất cả thiết bị
    // đang đăng nhập cùng Telegram ID.
    io.to(`myplaylist:${telegramId}`).emit('communityChatMyReactionUpdated', {
      messageId,
      myReaction
    });

    return res.json({
      success: true,
      action,
      reactions,
      myReaction
    });

  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}

    console.error('❌ Community Chat reaction error:', error);

    return res.status(500).json({
      success: false,
      message: 'Không thể cập nhật reaction.'
    });

  } finally {
    client.release();
  }
});

// ==================== END COMMUNITY CHAT REACTION API ====================

// ==================== COMMUNITY GAME: BẦU CUA ĐẠI CHIẾN (15 NGƯỜI / 10 VÁN) ====================
const BAUCUA_MAX_PLAYERS = 15;
const BAUCUA_MIN_PLAYERS_TO_START = 3;
const BAUCUA_TOTAL_ROUNDS = 10;
const BAUCUA_BET_DURATION_MS = 45000;
const BAUCUA_READY_SHORTEN_THRESHOLD = 3;
const BAUCUA_SHORTENED_BET_DURATION_MS = 15000;
const BAUCUA_SHAKE_DURATION_MS = 3500;
const BAUCUA_REVEAL_DURATION_MS = 4500;
const BAUCUA_PODIUM_DURATION_MS = 8000;
const BAUCUA_INITIAL_BALANCE = 2000;
const BAUCUA_RELIEF_AMOUNT = 300;
const BAUCUA_RELIEF_COOLDOWN_MS = 15 * 60 * 1000;
const BAUCUA_DAILY_CHECKIN_AMOUNT = 500;
const BAUCUA_LOAN_MIN_AMOUNT = 10;
const BAUCUA_LOAN_MAX_AMOUNT = 500;
const BAUCUA_LOAN_TTL_MS = 90 * 1000;
const BAUCUA_GIFT_MIN_AMOUNT = 10;
const BAUCUA_GIFT_MAX_AMOUNT = 50000;
const BAUCUA_MASCOTS = ['nai', 'bau', 'ga', 'ca', 'cua', 'tom'];
const BAUCUA_MASCOT_LABELS = {
  nai: '🦌 Nai',
  bau: '🎃 Bầu',
  ga: '🐓 Gà',
  ca: '🐟 Cá',
  cua: '🦀 Cua',
  tom: '🦐 Tôm'
};
const BAUCUA_ALLOWED_CHIPS = new Set([50, 100, 200, 500]);

let bauCuaMutationQueue = Promise.resolve();
function enqueueBauCuaMutation(task) {
  const run = bauCuaMutationQueue.then(task, task);
  bauCuaMutationQueue = run.catch(() => {});
  return run;
}

function createEmptyMascotBets() {
  return { nai: 0, bau: 0, ga: 0, ca: 0, cua: 0, tom: 0 };
}

const bauCuaRoom = {
  phase: 'lobby', // lobby | betting | shaking | reveal | podium
  round: 0,
  totalRounds: BAUCUA_TOTAL_ROUNDS,
  maxPlayers: BAUCUA_MAX_PLAYERS,
  hostTelegramId: null,
  players: new Map(),
  dice: [],
  history: [],
  podium: [],
  phaseEndsAt: null,
  phaseTimer: null,
  phaseToken: 0,
  timerShortenedThisRound: false
};

const pendingCoinLoans = new Map(); // loanId -> { id, fromTelegramId, fromName, toTelegramId, toName, amount, note, createdAt, expiresAt, timer }
const pendingDebtCollects = new Map(); // collectId -> { id, lenderTelegramId, lenderName, borrowerTelegramId, borrowerName, amount, note, createdAt, expiresAt, timer }
const bauCuaDanmakuCooldown = new Map(); // telegramId -> lastSentMs
const bauCuaRecentDanmaku = []; // tối đa 8 comment gần nhất để đồng bộ cho người mới vào
const BAUCUA_DANMAKU_COOLDOWN_MS = 2000;
const BAUCUA_DANMAKU_MAX_CHARS = 60;
const BAUCUA_DANMAKU_MAX_HISTORY = 8;
const BAUCUA_DANMAKU_TTL_MS = 3 * 60 * 1000;

function getActiveBauCuaDanmakuHistory() {
  const cutoff = Date.now() - BAUCUA_DANMAKU_TTL_MS;
  while (bauCuaRecentDanmaku.length > 0 && bauCuaRecentDanmaku[0].createdAt < cutoff) {
    bauCuaRecentDanmaku.shift();
  }
  return [...bauCuaRecentDanmaku];
}
let activeTreasureChest = null; // { id, totalCoins, maxRecipients, creatorTelegramId, creatorName, createdAt, claimedUsers: Map<telegramId, share> }
let bauCuaGameEnabled = true;

async function loadBauCuaGlobalState() {
  try {
    const res = await pool.query(`
      SELECT value_json AS "valueJson"
      FROM game_global_state
      WHERE key = 'baucua_enabled'
      LIMIT 1
    `);
    if (res.rows[0]?.valueJson && typeof res.rows[0].valueJson.enabled === 'boolean') {
      bauCuaGameEnabled = res.rows[0].valueJson.enabled;
    }
  } catch (err) {
    console.error('❌ Lỗi tải trạng thái game Bầu Cua:', err);
  }
}

function clearBauCuaPhaseTimer() {
  if (bauCuaRoom.phaseTimer) {
    clearTimeout(bauCuaRoom.phaseTimer);
    bauCuaRoom.phaseTimer = null;
  }
  bauCuaRoom.phaseEndsAt = null;
  bauCuaRoom.phaseToken += 1;
}

function scheduleBauCuaNextPhase(delayMs, callback) {
  clearBauCuaPhaseTimer();
  const token = bauCuaRoom.phaseToken;
  const safeDelay = Math.max(200, Number(delayMs) || 0);
  bauCuaRoom.phaseEndsAt = Date.now() + safeDelay;
  bauCuaRoom.phaseTimer = setTimeout(() => {
    bauCuaRoom.phaseTimer = null;
    enqueueBauCuaMutation(async () => {
      if (token !== bauCuaRoom.phaseToken) return;
      await callback();
    }).catch(error => {
      console.error('❌ Bầu Cua phase transition error:', error);
    });
  }, safeDelay);
}

function getVietnamDateKey(nowMs = Date.now()) {
  const vnTime = new Date(Number(nowMs) + 7 * 60 * 60 * 1000);
  const year = vnTime.getUTCFullYear();
  const month = String(vnTime.getUTCMonth() + 1).padStart(2, '0');
  const day = String(vnTime.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

async function ensureGameWallet(telegramId, client = pool) {
  const id = String(telegramId || '').trim();
  if (!id) throw new Error('Thiếu Telegram ID');

  await client.query(`
    INSERT INTO game_wallets (telegram_id, balance)
    VALUES ($1, $2)
    ON CONFLICT (telegram_id) DO NOTHING
  `, [id, BAUCUA_INITIAL_BALANCE]);

  const res = await client.query(`
    SELECT
      telegram_id AS "telegramId",
      balance,
      total_won AS "totalWon",
      matches_won AS "matchesWon",
      last_relief_at AS "lastReliefAt",
      last_checkin_date AS "lastCheckinDate"
    FROM game_wallets
    WHERE telegram_id = $1
    LIMIT 1
  `, [id]);

  const row = res.rows[0] || {};
  const lastCheckinDate = row.lastCheckinDate ? String(row.lastCheckinDate) : null;
  return {
    telegramId: id,
    balance: Math.max(0, Number(row.balance) || 0),
    totalWon: Number(row.totalWon) || 0,
    matchesWon: Number(row.matchesWon) || 0,
    lastReliefAt: row.lastReliefAt ? new Date(row.lastReliefAt).getTime() : null,
    lastCheckinDate,
    checkedInToday: lastCheckinDate === getVietnamDateKey()
  };
}

async function fetchTelegramUserProfiles(telegramIds) {
  const ids = Array.from(new Set(telegramIds.map(id => String(id)).filter(Boolean)));
  const profiles = new Map();
  if (ids.length === 0) return profiles;

  const cloudinaryConfig = getCloudinaryConfig();
  const res = await pool.query(`
    SELECT
      u.telegram_id AS "telegramId",
      u.username,
      u.first_name AS "firstName",
      u.last_name AS "lastName",
      u.avatar_key AS "avatarKey",
      COALESCE(w.balance, $2) AS balance,
      COALESCE(w.matches_won, 0) AS "matchesWon",
      up.pet_id AS "equippedPetId",
      COALESCE(up.level, 1) AS "equippedPetLevel"
    FROM users u
    LEFT JOIN game_wallets w ON w.telegram_id = u.telegram_id
    LEFT JOIN user_pets up ON up.telegram_id = u.telegram_id AND up.is_equipped = TRUE
    WHERE u.telegram_id = ANY($1::text[])
  `, [ids, BAUCUA_INITIAL_BALANCE]);

  for (const row of res.rows) {
    const id = String(row.telegramId);
    const onlineEntry = onlineUsers.get(id);
    const fullName = [row.firstName, row.lastName].filter(Boolean).join(' ').trim();
    const displayName = onlineEntry?.name || fullName || (row.username ? `@${row.username}` : 'Người chơi');
    const avatarUrl = row.avatarKey && cloudinaryConfig.cloudName
      ? `https://res.cloudinary.com/${cloudinaryConfig.cloudName}/image/upload/${row.avatarKey}`
      : null;
    const equippedPet = row.equippedPetId ? (PET_CATALOG_MAP.get(row.equippedPetId) || null) : null;

    profiles.set(id, {
      telegramId: id,
      name: displayName,
      avatarUrl,
      petSpriteUrl: equippedPet?.spriteUrl || null,
      petSpriteRows: equippedPet?.spriteRows || 6,
      petName: equippedPet?.name || null,
      petLevel: equippedPet ? Math.max(1, Number(row.equippedPetLevel) || 1) : 1,
      balance: Math.max(0, Number(row.balance) || 0),
      matchesWon: Number(row.matchesWon) || 0
    });
  }

  for (const id of ids) {
    if (!profiles.has(id)) {
      const onlineEntry = onlineUsers.get(id);
      profiles.set(id, {
        telegramId: id,
        name: onlineEntry?.name || 'Người chơi',
        avatarUrl: null,
        balance: BAUCUA_INITIAL_BALANCE,
        matchesWon: 0
      });
    }
  }

  return profiles;
}

function getPlayerBetTotal(player) {
  if (!player?.bets) return 0;
  return BAUCUA_MASCOTS.reduce((sum, key) => sum + (Number(player.bets[key]) || 0), 0);
}

function getPoolTotals() {
  const totals = createEmptyMascotBets();
  for (const player of bauCuaRoom.players.values()) {
    for (const mascot of BAUCUA_MASCOTS) {
      totals[mascot] += Number(player.bets?.[mascot]) || 0;
    }
  }
  return totals;
}

function buildBauCuaPublicRoomPayload(profilesMap) {
  const playersList = Array.from(bauCuaRoom.players.values())
    .sort((a, b) => a.joinedAt - b.joinedAt)
    .map((p, index) => {
      const profile = profilesMap.get(p.telegramId);
      const balance = profile ? profile.balance : p.balance;
      p.balance = balance;
      if (profile?.name) p.name = profile.name;
      if (profile?.avatarUrl !== undefined) p.avatarUrl = profile.avatarUrl;
      if (profile?.petSpriteUrl !== undefined) p.petSpriteUrl = profile.petSpriteUrl;
      if (profile?.petSpriteRows !== undefined) p.petSpriteRows = profile.petSpriteRows;
      if (profile?.petLevel !== undefined) p.petLevel = profile.petLevel;
      return {
        slot: index + 1,
        telegramId: p.telegramId,
        name: p.name,
        avatarUrl: p.avatarUrl || null,
        petSpriteUrl: p.petSpriteUrl || null,
        petSpriteRows: p.petSpriteRows || 6,
        petLevel: p.petLevel || 1,
        balance,
        netProfit: Number(p.netProfit) || 0,
        lastRoundNet: Number(p.lastRoundNet) || 0,
        lastRoundPayout: Number(p.lastRoundPayout) || 0,
        isHost: p.telegramId === bauCuaRoom.hostTelegramId,
        ready: Boolean(p.ready),
        bets: { ...p.bets },
        betTotal: getPlayerBetTotal(p)
      };
    });

  return {
    phase: bauCuaRoom.phase,
    round: bauCuaRoom.round,
    totalRounds: bauCuaRoom.totalRounds,
    maxPlayers: bauCuaRoom.maxPlayers,
    minPlayersToStart: BAUCUA_MIN_PLAYERS_TO_START,
    hostTelegramId: bauCuaRoom.hostTelegramId,
    players: playersList,
    poolTotals: getPoolTotals(),
    dice: bauCuaRoom.phase === 'shaking' ? [] : [...bauCuaRoom.dice],
    history: [...bauCuaRoom.history],
    podium: [...bauCuaRoom.podium],
    phaseEndsAt: bauCuaRoom.phaseEndsAt,
    serverNow: Date.now()
  };
}

function formatCoinVi(value) {
  return Number(value || 0).toLocaleString('vi-VN');
}

async function postSystemCommunityChatAnnouncement(text) {
  const cleanText = String(text ?? '').trim();
  if (!cleanText) return null;

  const result = await pool.query(`
    INSERT INTO community_chat_messages (
      telegram_id,
      sender_name,
      message,
      expires_at
    )
    VALUES (
      $1,
      $2,
      $3,
      CURRENT_TIMESTAMP + ($4 * INTERVAL '1 hour')
    )
    RETURNING
      id,
      telegram_id AS "telegramId",
      sender_name AS "senderName",
      message,
      created_at AS "createdAt",
      expires_at AS "expiresAt",
      edited_at AS "editedAt",
      is_emphasized AS "isEmphasized"
  `, [
    'system:baucua',
    '🎲 Bầu Cua GEMS',
    cleanText,
    COMMUNITY_CHAT_RETENTION_HOURS
  ]);

  const saved = result.rows[0];
  const { telegramId: _sysId, ...publicMessage } = saved;
  const payload = {
    ...publicMessage,
    avatarUrl: null,
    reactions: [],
    replyTo: null,
    hasBeenRead: false,
    isOwn: false
  };

  io.to(COMMUNITY_CHAT_ROOM).emit('communityChatMessage', payload);
  return payload;
}

async function broadcastBauCuaRoomState() {
  const candidateIds = new Set([
    ...bauCuaRoom.players.keys(),
    ...onlineUsers.keys()
  ]);
  const profilesMap = await fetchTelegramUserProfiles(Array.from(candidateIds));
  const roomPayload = buildBauCuaPublicRoomPayload(profilesMap);
  const candidatesList = Array.from(profilesMap.values())
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'));

  io.to(COMMUNITY_CHAT_ROOM).emit('baucua:state', {
    room: roomPayload,
    onlineDirectory: candidatesList
  });

  // Đẩy số dư ví mới nhất cho từng thành viên đang tham gia trong phòng.
  for (const player of bauCuaRoom.players.values()) {
    const profile = profilesMap.get(player.telegramId);
    if (profile) {
      io.to(`myplaylist:${player.telegramId}`).emit('baucua:wallet', {
        telegramId: player.telegramId,
        balance: profile.balance,
        matchesWon: profile.matchesWon
      });
    }
  }
}

function buildLoansSnapshotForUser(telegramId) {
  const id = String(telegramId || '').trim();
  const incomingLoans = [];
  let outgoingLoan = null;
  if (!id) return { incomingLoans, outgoingLoan };

  for (const loan of pendingCoinLoans.values()) {
    if (loan.toTelegramId === id) {
      incomingLoans.push({
        id: loan.id,
        fromTelegramId: loan.fromTelegramId,
        fromName: loan.fromName,
        amount: loan.amount,
        note: loan.note,
        expiresAt: loan.expiresAt
      });
    } else if (loan.fromTelegramId === id) {
      outgoingLoan = {
        id: loan.id,
        toTelegramId: loan.toTelegramId,
        toName: loan.toName,
        amount: loan.amount,
        note: loan.note,
        expiresAt: loan.expiresAt
      };
    }
  }

  return { incomingLoans, outgoingLoan };
}

function emitLoansSnapshotToUser(telegramId) {
  const id = String(telegramId || '').trim();
  if (!id) return;
  io.to(`myplaylist:${id}`).emit('baucua:loansSnapshot', buildLoansSnapshotForUser(id));
}

async function emitBauCuaPersonalSnapshot(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;

  const wallet = await ensureGameWallet(telegramId);
  const candidateIds = new Set([
    telegramId,
    ...bauCuaRoom.players.keys(),
    ...onlineUsers.keys()
  ]);
  const profilesMap = await fetchTelegramUserProfiles(Array.from(candidateIds));
  const roomPayload = buildBauCuaPublicRoomPayload(profilesMap);
  const candidatesList = Array.from(profilesMap.values())
    .sort((a, b) => a.name.localeCompare(b.name, 'vi'));

  const loansSnapshot = buildLoansSnapshotForUser(telegramId);

  socket.emit('baucua:state', {
    room: roomPayload,
    onlineDirectory: candidatesList
  });
  socket.emit('baucua:wallet', {
    telegramId,
    balance: wallet.balance,
    matchesWon: wallet.matchesWon,
    lastReliefAt: wallet.lastReliefAt,
    lastCheckinDate: wallet.lastCheckinDate,
    checkedInToday: wallet.checkedInToday
  });
  socket.emit('baucua:loansSnapshot', loansSnapshot);
  socket.emit('baucua:gameEnabledChanged', {
    enabled: bauCuaGameEnabled
  });
  socket.emit('baucua:debtsSnapshot', await buildDebtsSnapshotForUser(telegramId));
  socket.emit('baucua:danmakuHistory', getActiveBauCuaDanmakuHistory());
  socket.emit('caro:lobby', buildCaroLobbyPayload());
  const userCaroTable = findCaroTableByUser(telegramId);
  if (userCaroTable) {
    socket.emit('caro:tableState', buildCaroTablePayload(userCaroTable));
  }

  if (
    bauCuaGameEnabled &&
    activeTreasureChest &&
    activeTreasureChest.claimedUsers.size < activeTreasureChest.maxRecipients &&
    !activeTreasureChest.claimedUsers.has(telegramId)
  ) {
    socket.emit('treasure:spawn', buildPublicTreasurePayload(activeTreasureChest));
  }
}

async function handleBauCuaGetStateSocket(socket) {
  await emitBauCuaPersonalSnapshot(socket);
}

async function evictZeroBalanceBauCuaPlayers() {
  if (bauCuaRoom.players.size === 0) return false;
  const ids = Array.from(bauCuaRoom.players.keys());
  const profiles = await fetchTelegramUserProfiles(ids);
  const evictedIds = [];

  for (const id of ids) {
    const p = bauCuaRoom.players.get(id);
    if (!p) continue;
    const balance = profiles.has(id) ? Number(profiles.get(id).balance || 0) : Number(p.balance || 0);
    p.balance = balance;
    const betTotal = bauCuaRoom.phase === 'betting' ? getPlayerBetTotal(p) : 0;
    if (balance <= 0 && betTotal === 0) {
      bauCuaRoom.players.delete(id);
      evictedIds.push(id);
      io.to(`myplaylist:${id}`).emit('baucua:wallet', {
        telegramId: id,
        balance: Math.max(0, balance)
      });
      io.to(`myplaylist:${id}`).emit('baucua:toast', {
        type: 'info',
        message: '💸 Bạn đã hết Xu (0 Xu) nên được đưa ra sảnh chờ để xem. Có Xu trở lại hãy bấm Tham gia nhé!'
      });
    }
  }

  if (evictedIds.length > 0 && bauCuaRoom.hostTelegramId && !bauCuaRoom.players.has(bauCuaRoom.hostTelegramId)) {
    const remaining = Array.from(bauCuaRoom.players.values()).sort((a, b) => a.joinedAt - b.joinedAt);
    bauCuaRoom.hostTelegramId = remaining[0]?.telegramId || null;
  }

  return evictedIds.length > 0;
}

async function beginBauCuaBettingRound(nextRound) {
  for (const p of bauCuaRoom.players.values()) {
    p.bets = createEmptyMascotBets();
    p.lastRoundNet = 0;
    p.lastRoundPayout = 0;
    p.ready = false;
  }

  await evictZeroBalanceBauCuaPlayers();
  if (bauCuaRoom.players.size === 0) {
    clearBauCuaPhaseTimer();
    bauCuaRoom.phase = 'lobby';
    bauCuaRoom.round = 0;
    bauCuaRoom.dice = [];
    bauCuaRoom.hostTelegramId = null;
    await broadcastBauCuaRoomState();
    return;
  }

  bauCuaRoom.phase = 'betting';
  bauCuaRoom.round = nextRound;
  bauCuaRoom.dice = [];
  bauCuaRoom.timerShortenedThisRound = false;
  if (nextRound === 1) {
    bauCuaRoom.history = [];
    bauCuaRoom.podium = [];
    for (const p of bauCuaRoom.players.values()) {
      p.netProfit = 0;
    }
  }

  scheduleBauCuaNextPhase(BAUCUA_BET_DURATION_MS, runBauCuaShakePhase);
  await broadcastBauCuaRoomState();
}

async function evaluateBauCuaReadyAndTimer() {
  if (bauCuaRoom.phase !== 'betting' || bauCuaRoom.players.size === 0) return false;

  let readyCount = 0;
  for (const p of bauCuaRoom.players.values()) {
    if (p.ready) readyCount += 1;
  }

  // 1. Khi đạt mốc 3 người bấm Đã xong (và chưa rút ngắn trong ván này):
  // Chỉ rút ngắn còn 15s nếu thời gian còn lại > 15s; nếu <= 15s thì vô hiệu hóa rút ngắn.
  if (readyCount >= BAUCUA_READY_SHORTEN_THRESHOLD && !bauCuaRoom.timerShortenedThisRound) {
    bauCuaRoom.timerShortenedThisRound = true;
    const remainingMs = Math.max(0, (Number(bauCuaRoom.phaseEndsAt) || 0) - Date.now());
    if (remainingMs > BAUCUA_SHORTENED_BET_DURATION_MS) {
      scheduleBauCuaNextPhase(BAUCUA_SHORTENED_BET_DURATION_MS, runBauCuaShakePhase);
      io.to(COMMUNITY_CHAT_ROOM).emit('baucua:toast', {
        type: 'info',
        message: '⚡ Đã có 3 người bấm Đã xong — rút ngắn thời gian đếm ngược còn 15s!'
      });
      return false;
    }
  }

  // 2. Nếu từ 4 người trở lên và TẤT CẢ đều bấm Đã xong -> lắc mở kết quả ngay
  if (bauCuaRoom.players.size > BAUCUA_READY_SHORTEN_THRESHOLD && readyCount === bauCuaRoom.players.size) {
    clearBauCuaPhaseTimer();
    await runBauCuaShakePhase();
    return true;
  }

  return false;
}

async function runBauCuaShakePhase() {
  if (bauCuaRoom.players.size === 0) {
    clearBauCuaPhaseTimer();
    bauCuaRoom.phase = 'lobby';
    bauCuaRoom.round = 0;
    bauCuaRoom.hostTelegramId = null;
    await broadcastBauCuaRoomState();
    return;
  }

  bauCuaRoom.phase = 'shaking';
  // Sinh trước kết quả mật mã học nhưng CHƯA phát ra ngoài cho tới pha reveal.
  bauCuaRoom.dice = [
    BAUCUA_MASCOTS[crypto.randomInt(0, BAUCUA_MASCOTS.length)],
    BAUCUA_MASCOTS[crypto.randomInt(0, BAUCUA_MASCOTS.length)],
    BAUCUA_MASCOTS[crypto.randomInt(0, BAUCUA_MASCOTS.length)]
  ];

  scheduleBauCuaNextPhase(BAUCUA_SHAKE_DURATION_MS, runBauCuaRevealPhase);
  await broadcastBauCuaRoomState();
}

async function runBauCuaRevealPhase() {
  const dice = bauCuaRoom.dice.length === 3
    ? bauCuaRoom.dice
    : [
      BAUCUA_MASCOTS[crypto.randomInt(0, BAUCUA_MASCOTS.length)],
      BAUCUA_MASCOTS[crypto.randomInt(0, BAUCUA_MASCOTS.length)],
      BAUCUA_MASCOTS[crypto.randomInt(0, BAUCUA_MASCOTS.length)]
    ];
  bauCuaRoom.dice = dice;
  bauCuaRoom.phase = 'reveal';

  const counts = createEmptyMascotBets();
  for (const face of dice) {
    counts[face] = (counts[face] || 0) + 1;
  }

  const payouts = [];
  for (const player of bauCuaRoom.players.values()) {
    const stakeTotal = getPlayerBetTotal(player);
    let payout = 0;
    for (const mascot of BAUCUA_MASCOTS) {
      const stake = Number(player.bets?.[mascot]) || 0;
      if (stake > 0 && counts[mascot] > 0) {
        payout += stake * (1 + counts[mascot]);
      }
    }
    const net = payout - stakeTotal;
    player.lastRoundNet = net;
    player.lastRoundPayout = payout;
    player.netProfit = (Number(player.netProfit) || 0) + net;
    if (payout > 0 || net > 0) {
      payouts.push({
        telegramId: player.telegramId,
        payout,
        wonDelta: Math.max(0, net)
      });
    }
  }

  if (payouts.length > 0) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const item of payouts) {
        await ensureGameWallet(item.telegramId, client);
        await client.query(`
          UPDATE game_wallets
          SET
            balance = balance + $2,
            total_won = total_won + $3,
            updated_at = CURRENT_TIMESTAMP
          WHERE telegram_id = $1
        `, [item.telegramId, item.payout, item.wonDelta]);
      }
      await client.query('COMMIT');
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw error;
    } finally {
      client.release();
    }
  }

  bauCuaRoom.history.unshift({
    round: bauCuaRoom.round,
    dice: [...dice]
  });
  if (bauCuaRoom.history.length > 5) {
    bauCuaRoom.history.length = 5;
  }

  if (bauCuaRoom.round >= BAUCUA_TOTAL_ROUNDS) {
    scheduleBauCuaNextPhase(BAUCUA_REVEAL_DURATION_MS, runBauCuaPodiumPhase);
  } else {
    const nextRound = bauCuaRoom.round + 1;
    scheduleBauCuaNextPhase(BAUCUA_REVEAL_DURATION_MS, () => beginBauCuaBettingRound(nextRound));
  }

  await broadcastBauCuaRoomState();
}

async function runBauCuaPodiumPhase() {
  bauCuaRoom.phase = 'podium';

  const profilesMap = await fetchTelegramUserProfiles(Array.from(bauCuaRoom.players.keys()));
  const ranked = Array.from(bauCuaRoom.players.values())
    .map((p) => {
      const profile = profilesMap.get(p.telegramId);
      const balance = profile ? profile.balance : p.balance;
      return {
        telegramId: p.telegramId,
        name: profile?.name || p.name || 'Người chơi',
        avatarUrl: profile?.avatarUrl || p.avatarUrl || null,
        netProfit: Number(p.netProfit) || 0,
        balance
      };
    })
    .sort((a, b) => {
      if (b.netProfit !== a.netProfit) return b.netProfit - a.netProfit;
      return b.balance - a.balance;
    });

  bauCuaRoom.podium = ranked;

  const champion = ranked[0] || null;
  if (champion) {
    try {
      await ensureGameWallet(champion.telegramId);
      await pool.query(`
        UPDATE game_wallets
        SET matches_won = matches_won + 1, updated_at = CURRENT_TIMESTAMP
        WHERE telegram_id = $1
      `, [champion.telegramId]);
    } catch (err) {
      console.error('❌ Lỗi cập nhật matches_won Bầu Cua:', err);
    }

    const runnerUp = ranked[1] || null;
    const formatNet = (n) => (n >= 0 ? `+${formatCoinVi(n)}` : formatCoinVi(n));
    let announcement = `🏆 Khép lại ${BAUCUA_TOTAL_ROUNDS} ván Bầu Cua Đại Chiến! Quán quân: ${champion.name} (${formatNet(champion.netProfit)} Xu)`;
    if (runnerUp) {
      announcement += ` · Á quân: ${runnerUp.name} (${formatNet(runnerUp.netProfit)} Xu)`;
    }
    announcement += '. Chúc mừng! 🎉';

    postSystemCommunityChatAnnouncement(announcement).catch(err => {
      console.error('❌ Lỗi đăng thông báo Quán quân vào Chat:', err);
    });
  }

  clearBauCuaPhaseTimer();
  bauCuaRoom.phaseEndsAt = null;
  await broadcastBauCuaRoomState();
}

async function resetBauCuaToLobby() {
  clearBauCuaPhaseTimer();
  bauCuaRoom.phase = 'lobby';
  bauCuaRoom.round = 0;
  bauCuaRoom.dice = [];
  for (const p of bauCuaRoom.players.values()) {
    p.bets = createEmptyMascotBets();
    p.netProfit = 0;
    p.lastRoundNet = 0;
    p.lastRoundPayout = 0;
  }
  await broadcastBauCuaRoomState();
}

async function handleBauCuaJoin(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;

  if (!bauCuaGameEnabled) {
    socket.emit('baucua:error', { message: '🔒 Game Bầu Cua hiện đang tạm khóa bởi Owner.' });
    return;
  }

  const wallet = await ensureGameWallet(telegramId);
  if (bauCuaRoom.players.has(telegramId)) {
    await emitBauCuaPersonalSnapshot(socket);
    return;
  }

  if (wallet.balance <= 0) {
    socket.emit('baucua:error', {
      message: '💸 Ví bạn đang có 0 Xu! Hãy vay Xu, nhận cứu trợ hoặc mở Rương Báu để có Xu trước khi vào bàn.'
    });
    return;
  }

  if (bauCuaRoom.players.size >= BAUCUA_MAX_PLAYERS) {
    socket.emit('baucua:error', {
      message: `Sảnh đã đủ tối đa ${BAUCUA_MAX_PLAYERS} người chơi!`
    });
    return;
  }

  const prevWatched = removeSpectatorFromAllCaroTables(telegramId);
  if (prevWatched && prevWatched.id !== table.id) {
    emitCaroTableState(prevWatched);
  }

  const profiles = await fetchTelegramUserProfiles([telegramId]);
  const profile = profiles.get(telegramId);

  bauCuaRoom.players.set(telegramId, {
    telegramId,
    name: profile?.name || 'Người chơi',
    avatarUrl: profile?.avatarUrl || null,
    joinedAt: Date.now(),
    balance: wallet.balance,
    netProfit: 0,
    lastRoundNet: 0,
    lastRoundPayout: 0,
    ready: false,
    bets: createEmptyMascotBets()
  });

  if (!bauCuaRoom.hostTelegramId || !bauCuaRoom.players.has(bauCuaRoom.hostTelegramId)) {
    bauCuaRoom.hostTelegramId = telegramId;
  }

  await broadcastBauCuaRoomState();
}

async function handleBauCuaLeave(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;

  const player = bauCuaRoom.players.get(telegramId);
  if (!player) return;

  if (bauCuaRoom.phase === 'shaking') {
    socket.emit('baucua:error', {
      message: '🎲 Đĩa đang lắc, vui lòng chờ mở bát xong vài giây nhé!'
    });
    return;
  }

  const refund = bauCuaRoom.phase === 'betting' ? getPlayerBetTotal(player) : 0;
  if (refund > 0) {
    const creditRes = await pool.query(`
      UPDATE game_wallets
      SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1
      RETURNING balance, matches_won AS "matchesWon"
    `, [telegramId, refund]);
    if (creditRes.rows[0]) {
      io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
        telegramId,
        balance: Math.max(0, Number(creditRes.rows[0].balance) || 0),
        matchesWon: Number(creditRes.rows[0].matchesWon) || 0
      });
    }
  }

  bauCuaRoom.players.delete(telegramId);

  if (bauCuaRoom.players.size === 0) {
    bauCuaRoom.hostTelegramId = null;
    clearBauCuaPhaseTimer();
    bauCuaRoom.phase = 'lobby';
    bauCuaRoom.round = 0;
    bauCuaRoom.dice = [];
    bauCuaRoom.history = [];
    bauCuaRoom.podium = [];
  } else if (bauCuaRoom.hostTelegramId === telegramId) {
    const remaining = Array.from(bauCuaRoom.players.values()).sort((a, b) => a.joinedAt - b.joinedAt);
    bauCuaRoom.hostTelegramId = remaining[0]?.telegramId || null;
  }

  if (await evaluateBauCuaReadyAndTimer()) return;
  await broadcastBauCuaRoomState();
}

async function handleBauCuaStartMatch(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;

  if (!bauCuaGameEnabled) {
    socket.emit('baucua:error', { message: '🔒 Game Bầu Cua hiện đang tạm khóa bởi Owner.' });
    return;
  }

  const isAdminOrOwner = socket.isAdmin === true || socket.adminRole === 'owner';

  if (!isAdminOrOwner) {
    socket.emit('baucua:error', {
      message: 'Chỉ Admin hoặc Owner mới có quyền bấm Bắt đầu trận!'
    });
    return;
  }

  if (bauCuaRoom.phase !== 'lobby' && bauCuaRoom.phase !== 'podium') {
    socket.emit('baucua:error', {
      message: 'Trận đấu đang diễn ra rồi!'
    });
    return;
  }

  if (await evictZeroBalanceBauCuaPlayers()) {
    await broadcastBauCuaRoomState();
  }

  if (bauCuaRoom.players.size < BAUCUA_MIN_PLAYERS_TO_START) {
    socket.emit('baucua:error', {
      message: `Cần ít nhất ${BAUCUA_MIN_PLAYERS_TO_START} người bấm Tham gia mới có thể bắt đầu trận!`
    });
    return;
  }

  await beginBauCuaBettingRound(1);
}

async function handleBauCuaPlaceBet(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;

  if (!bauCuaGameEnabled) {
    socket.emit('baucua:error', { message: '🔒 Game Bầu Cua đã tạm khóa!' });
    return;
  }

  if (bauCuaRoom.phase !== 'betting') {
    socket.emit('baucua:error', { message: 'Hiện không trong thời gian đặt cược!' });
    return;
  }

  const player = bauCuaRoom.players.get(telegramId);
  if (!player) {
    socket.emit('baucua:error', { message: 'Hãy bấm Tham gia sảnh trước khi đặt cược!' });
    return;
  }

  const mascot = String(payload.mascot || '').trim();
  const amount = Number.parseInt(payload.amount, 10);
  if (!BAUCUA_MASCOTS.includes(mascot) || !BAUCUA_ALLOWED_CHIPS.has(amount)) {
    socket.emit('baucua:error', { message: 'Lựa chọn linh vật hoặc mức cược không hợp lệ.' });
    return;
  }

  await ensureGameWallet(telegramId);
  const debitResult = await pool.query(`
    UPDATE game_wallets
    SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
    WHERE telegram_id = $1 AND balance >= $2
    RETURNING balance
  `, [telegramId, amount]);

  if (debitResult.rowCount === 0) {
    socket.emit('baucua:error', {
      message: 'Không đủ Xu! Bạn có thể bấm 🤝 Vay Xu bạn bè hoặc nhận trợ cấp khi về 0 Xu.'
    });
    return;
  }

  player.balance = Number(debitResult.rows[0].balance) || 0;
  player.bets[mascot] = (Number(player.bets[mascot]) || 0) + amount;
  player.ready = false;

  await broadcastBauCuaRoomState();
}

async function handleBauCuaClearBets(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;

  if (bauCuaRoom.phase !== 'betting') {
    socket.emit('baucua:error', { message: 'Chỉ được hoàn cược khi đang mở đặt cược!' });
    return;
  }

  const player = bauCuaRoom.players.get(telegramId);
  if (!player) return;

  const refund = getPlayerBetTotal(player);
  if (refund <= 0 && !player.ready) return;

  if (refund > 0) {
    const creditResult = await pool.query(`
      UPDATE game_wallets
      SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1
      RETURNING balance
    `, [telegramId, refund]);
    player.balance = Number(creditResult.rows[0]?.balance) || player.balance;
  }

  player.bets = createEmptyMascotBets();
  player.ready = false;

  await broadcastBauCuaRoomState();
}

async function handleBauCuaToggleReady(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;

  if (bauCuaRoom.phase !== 'betting') {
    socket.emit('baucua:error', { message: 'Chỉ xác nhận xong trong pha đặt cược!' });
    return;
  }

  const player = bauCuaRoom.players.get(telegramId);
  if (!player) {
    socket.emit('baucua:error', { message: 'Hãy bấm Tham gia sảnh trước!' });
    return;
  }

  player.ready = !player.ready;
  if (await evaluateBauCuaReadyAndTimer()) return;
  await broadcastBauCuaRoomState();
}

async function handleBauCuaGetLeaderboard(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;

  await ensureGameWallet(telegramId);
  const cloudinaryConfig = getCloudinaryConfig();
  const topRes = await pool.query(`
    SELECT
      w.telegram_id AS "telegramId",
      w.balance,
      w.matches_won AS "matchesWon",
      w.total_won AS "totalWon",
      u.username,
      u.first_name AS "firstName",
      u.last_name AS "lastName",
      u.avatar_key AS "avatarKey",
      up.pet_id AS "equippedPetId",
      COALESCE(up.level, 1) AS "equippedPetLevel"
    FROM game_wallets w
    LEFT JOIN users u ON u.telegram_id = w.telegram_id
    LEFT JOIN user_pets up ON up.telegram_id = w.telegram_id AND up.is_equipped = TRUE
    ORDER BY w.balance DESC, w.matches_won DESC, w.total_won DESC, w.telegram_id ASC
    LIMIT 50
  `);

  const entries = topRes.rows.map((row, idx) => {
    const id = String(row.telegramId);
    const onlineEntry = onlineUsers.get(id);
    const fullName = [row.firstName, row.lastName].filter(Boolean).join(' ').trim();
    const name = onlineEntry?.name || fullName || (row.username ? `@${row.username}` : 'Người chơi');
    const avatarUrl = row.avatarKey && cloudinaryConfig.cloudName
      ? `https://res.cloudinary.com/${cloudinaryConfig.cloudName}/image/upload/${row.avatarKey}`
      : null;
    const equippedPet = row.equippedPetId ? (PET_CATALOG_MAP.get(row.equippedPetId) || null) : null;
    return {
      rank: idx + 1,
      telegramId: id,
      name,
      avatarUrl,
      petSpriteUrl: equippedPet?.spriteUrl || null,
      petSpriteRows: equippedPet?.spriteRows || 6,
      petLevel: equippedPet ? Math.max(1, Number(row.equippedPetLevel) || 1) : 1,
      balance: Math.max(0, Number(row.balance) || 0),
      matchesWon: Number(row.matchesWon) || 0,
    };
  });

  let myRank = entries.find((item) => item.telegramId === telegramId) || null;
  if (!myRank) {
    const rankRes = await pool.query(`
      WITH ranked AS (
        SELECT
          telegram_id,
          balance,
          matches_won,
          ROW_NUMBER() OVER (ORDER BY balance DESC, matches_won DESC, total_won DESC, telegram_id ASC) AS rank
        FROM game_wallets
      )
      SELECT telegram_id AS "telegramId", balance, matches_won AS "matchesWon", rank
      FROM ranked
      WHERE telegram_id = $1
      LIMIT 1
    `, [telegramId]);
    if (rankRes.rows[0]) {
      const r = rankRes.rows[0];
      myRank = {
        rank: Number(r.rank) || 0,
        telegramId,
        name: onlineUsers.get(telegramId)?.name || 'Bạn',
        avatarUrl: null,
        balance: Math.max(0, Number(r.balance) || 0),
        matchesWon: Number(r.matchesWon) || 0,
      };
    }
  }

  socket.emit('baucua:leaderboard', {
    entries,
    myRank,
    generatedAt: Date.now()
  });
}

function buildPublicTreasurePayload(chest) {
  if (!chest) return null;
  return {
    id: chest.id,
    totalCoins: chest.totalCoins,
    maxRecipients: chest.maxRecipients,
    claimedCount: chest.claimedUsers.size,
    creatorName: chest.creatorName,
    createdAt: chest.createdAt
  };
}

async function handleTreasureCreate(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;

  if (socket.adminRole !== 'owner') {
    socket.emit('baucua:error', { message: 'Chỉ Owner mới có quyền tạo Rương Báu!' });
    return;
  }

  const totalCoins = Number.parseInt(payload.totalCoins, 10);
  const maxRecipients = Number.parseInt(payload.maxRecipients, 10);

  if (!Number.isInteger(totalCoins) || totalCoins < 10 || totalCoins > 500000) {
    socket.emit('baucua:error', { message: 'Tổng số Xu phải từ 10 đến 500.000 Xu.' });
    return;
  }
  if (!Number.isInteger(maxRecipients) || maxRecipients < 1 || maxRecipients > 100) {
    socket.emit('baucua:error', { message: 'Số người nhận phải từ 1 đến 100 người.' });
    return;
  }
  if (totalCoins < maxRecipients) {
    socket.emit('baucua:error', { message: 'Tổng số Xu phải lớn hơn hoặc bằng số người nhận.' });
    return;
  }

  const prevWatched = removeSpectatorFromAllCaroTables(telegramId);
  if (prevWatched && prevWatched.id !== table.id) {
    emitCaroTableState(prevWatched);
  }

  const profiles = await fetchTelegramUserProfiles([telegramId]);
  const creatorName = profiles.get(telegramId)?.name || 'Owner';

  activeTreasureChest = {
    id: crypto.randomUUID(),
    totalCoins,
    maxRecipients,
    creatorTelegramId: telegramId,
    creatorName,
    createdAt: Date.now(),
    claimedUsers: new Map()
  };

  io.to(COMMUNITY_CHAT_ROOM).emit('treasure:spawn', buildPublicTreasurePayload(activeTreasureChest));
}

async function handleTreasureClaim(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;

  const chestId = String(payload.chestId || '').trim();
  const chest = activeTreasureChest;
  if (!chest || (chestId && chest.id !== chestId)) {
    socket.emit('treasure:claimResult', {
      ok: false,
      chestId,
      message: 'Rương báu này đã kết thúc hoặc không còn tồn tại!'
    });
    return;
  }

  if (chest.claimedUsers.has(telegramId)) {
    const prevAmount = chest.claimedUsers.get(telegramId);
    socket.emit('treasure:claimResult', {
      ok: false,
      alreadyClaimed: true,
      chestId: chest.id,
      amount: prevAmount,
      message: `Bạn đã mở rương này rồi (+${formatCoinVi(prevAmount)} Xu)!`
    });
    return;
  }

  if (chest.claimedUsers.size >= chest.maxRecipients) {
    socket.emit('treasure:claimResult', {
      ok: false,
      chestId: chest.id,
      message: 'Chậm tay mất rồi! Rương báu đã đủ người nhận.'
    });
    return;
  }

  const claimIndex = chest.claimedUsers.size;
  const baseShare = Math.floor(chest.totalCoins / chest.maxRecipients);
  const remainder = chest.totalCoins % chest.maxRecipients;
  const share = baseShare + (claimIndex < remainder ? 1 : 0);

  await ensureGameWallet(telegramId);
  const creditRes = await pool.query(`
    UPDATE game_wallets
    SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP
    WHERE telegram_id = $1
    RETURNING balance, matches_won AS "matchesWon"
  `, [telegramId, share]);

  chest.claimedUsers.set(telegramId, share);

  const newBalance = Math.max(0, Number(creditRes.rows[0]?.balance) || 0);
  const matchesWon = Number(creditRes.rows[0]?.matchesWon) || 0;
  const seatedPlayer = bauCuaRoom.players.get(telegramId);
  if (seatedPlayer) {
    seatedPlayer.balance = newBalance;
  }

  io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
    telegramId,
    balance: newBalance,
    matchesWon
  });

  socket.emit('treasure:claimResult', {
    ok: true,
    chestId: chest.id,
    amount: share,
    totalCoins: chest.totalCoins,
    maxRecipients: chest.maxRecipients,
    claimOrder: claimIndex + 1,
    message: `🎉 Chúc mừng bạn đã nhận được ${formatCoinVi(share)} Xu từ Rương Báu!`
  });

  if (chest.claimedUsers.size >= chest.maxRecipients) {
    const closedInfo = buildPublicTreasurePayload(chest);
    activeTreasureChest = null;
    io.to(COMMUNITY_CHAT_ROOM).emit('treasure:closed', closedInfo);
  } else {
    io.to(COMMUNITY_CHAT_ROOM).emit('treasure:progress', buildPublicTreasurePayload(chest));
  }

  if (seatedPlayer) {
    await broadcastBauCuaRoomState();
  }
}

async function handleBauCuaClaimRelief(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;

  const player = bauCuaRoom.players.get(telegramId);
  const pendingBet = player ? getPlayerBetTotal(player) : 0;
  const wallet = await ensureGameWallet(telegramId);

  if (wallet.balance > 0 || pendingBet > 0) {
    socket.emit('baucua:error', {
      message: 'Chỉ được nhận trợ cấp 300 Xu khi ví đã về 0 Xu và không còn cược trên bàn!'
    });
    return;
  }

  if (wallet.lastReliefAt != null) {
    const elapsed = Date.now() - wallet.lastReliefAt;
    if (elapsed < BAUCUA_RELIEF_COOLDOWN_MS) {
      const waitMin = Math.ceil((BAUCUA_RELIEF_COOLDOWN_MS - elapsed) / 60000);
      socket.emit('baucua:error', {
        message: `Bạn vừa nhận trợ cấp gần đây. Vui lòng đợi ${waitMin} phút hoặc thử 🤝 Vay Xu bạn bè!`
      });
      return;
    }
  }

  const res = await pool.query(`
    UPDATE game_wallets
    SET
      balance = balance + $2,
      last_relief_at = CURRENT_TIMESTAMP,
      updated_at = CURRENT_TIMESTAMP
    WHERE telegram_id = $1 AND balance = 0
    RETURNING balance, matches_won AS "matchesWon", last_relief_at AS "lastReliefAt"
  `, [telegramId, BAUCUA_RELIEF_AMOUNT]);

  if (res.rowCount > 0) {
    const newBalance = Math.max(0, Number(res.rows[0].balance) || BAUCUA_RELIEF_AMOUNT);
    const matchesWon = Number(res.rows[0].matchesWon) || wallet.matchesWon || 0;
    const lastReliefAt = res.rows[0].lastReliefAt ? new Date(res.rows[0].lastReliefAt).getTime() : Date.now();
    if (player) player.balance = newBalance;
    io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
      telegramId,
      balance: newBalance,
      matchesWon,
      lastReliefAt
    });
    socket.emit('baucua:toast', {
      type: 'success',
      message: `🎁 Đã nhận trợ cấp miễn phí +${BAUCUA_RELIEF_AMOUNT} Xu!`
    });
    await broadcastBauCuaRoomState();
  } else {
    const freshWallet = await ensureGameWallet(telegramId);
    io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
      telegramId,
      balance: freshWallet.balance,
      matchesWon: freshWallet.matchesWon,
      lastReliefAt: freshWallet.lastReliefAt
    });
  }
}

async function handleBauCuaLoanRequest(socket, payload = {}) {
  const fromTelegramId = String(socket.telegramId || '');
  const toTelegramId = String(payload.targetTelegramId || '').trim();
  const amount = Number.parseInt(payload.amount, 10);
  const noteRaw = String(payload.note ?? '').trim().replace(/\s+/g, ' ');
  const note = Array.from(noteRaw).slice(0, 80).join('');

  if (!fromTelegramId || !toTelegramId || fromTelegramId === toTelegramId) {
    socket.emit('baucua:error', { message: 'Vui lòng chọn người cho vay hợp lệ!' });
    return;
  }

  if (!Number.isInteger(amount) || amount < BAUCUA_LOAN_MIN_AMOUNT || amount > BAUCUA_LOAN_MAX_AMOUNT) {
    socket.emit('baucua:error', {
      message: `Số Xu mỗi lần vay phải từ ${BAUCUA_LOAN_MIN_AMOUNT} đến tối đa ${BAUCUA_LOAN_MAX_AMOUNT} Xu.`
    });
    return;
  }

  for (const existing of pendingCoinLoans.values()) {
    if (existing.fromTelegramId === fromTelegramId) {
      socket.emit('baucua:error', {
        message: `Bạn đang có 1 yêu cầu vay chờ ${existing.toName} phản hồi.`
      });
      return;
    }
  }

  const targetOnline = onlineUsers.has(toTelegramId) || bauCuaRoom.players.has(toTelegramId);
  if (!targetOnline) {
    socket.emit('baucua:error', { message: 'Người chơi này hiện không còn online trong phòng.' });
    return;
  }

  const lenderWallet = await ensureGameWallet(toTelegramId);
  if (lenderWallet.balance < amount) {
    socket.emit('baucua:error', {
      message: `Người này hiện chỉ còn ${formatCoinVi(lenderWallet.balance)} Xu, không đủ để cho vay ${formatCoinVi(amount)} Xu.`
    });
    return;
  }

  const profiles = await fetchTelegramUserProfiles([fromTelegramId, toTelegramId]);
  const fromName = profiles.get(fromTelegramId)?.name || 'Thành viên';
  const toName = profiles.get(toTelegramId)?.name || 'Thành viên';

  const loanId = crypto.randomBytes(6).toString('hex');
  const now = Date.now();
  const expiresAt = now + BAUCUA_LOAN_TTL_MS;

  const timer = setTimeout(() => {
    enqueueBauCuaMutation(async () => {
      const current = pendingCoinLoans.get(loanId);
      if (!current) return;
      pendingCoinLoans.delete(loanId);
      io.to(`myplaylist:${current.fromTelegramId}`).emit('baucua:loanResolved', {
        id: loanId,
        status: 'expired',
        message: `⏱ Yêu cầu vay ${formatCoinVi(current.amount)} Xu từ ${current.toName} đã hết hạn.`
      });
      io.to(`myplaylist:${current.toTelegramId}`).emit('baucua:loanResolved', {
        id: loanId,
        status: 'expired'
      });
    }).catch(() => {});
  }, BAUCUA_LOAN_TTL_MS);

  const loan = {
    id: loanId,
    fromTelegramId,
    fromName,
    toTelegramId,
    toName,
    amount,
    note,
    createdAt: now,
    expiresAt,
    timer
  };
  pendingCoinLoans.set(loanId, loan);

  io.to(`myplaylist:${toTelegramId}`).emit('baucua:loanIncoming', {
    id: loan.id,
    fromTelegramId: loan.fromTelegramId,
    fromName: loan.fromName,
    amount: loan.amount,
    note: loan.note,
    expiresAt: loan.expiresAt
  });

  emitLoansSnapshotToUser(fromTelegramId);
  io.to(`myplaylist:${fromTelegramId}`).emit('baucua:toast', {
    type: 'info',
    message: `📨 Đã gửi lời hỏi vay ${formatCoinVi(amount)} Xu tới ${toName}.`
  });
}

async function handleBauCuaLoanRespond(socket, payload = {}) {
  const responderId = String(socket.telegramId || '');
  const loanId = String(payload.loanId || '').trim();
  const accept = payload.accept === true;

  const loan = pendingCoinLoans.get(loanId);
  if (!loan) {
    if (loanId) {
      socket.emit('baucua:loanResolved', {
        id: loanId,
        status: 'expired',
        message: 'Yêu cầu vay Xu này đã hết hạn hoặc đã được xử lý.'
      });
    } else {
      socket.emit('baucua:error', { message: 'Yêu cầu vay Xu này đã hết hạn hoặc đã được xử lý.' });
    }
    return;
  }

  if (loan.toTelegramId !== responderId) {
    socket.emit('baucua:error', { message: 'Bạn không phải người nhận yêu cầu vay Xu này.' });
    return;
  }

  if (!accept) {
    clearTimeout(loan.timer);
    pendingCoinLoans.delete(loanId);
    io.to(`myplaylist:${loan.fromTelegramId}`).emit('baucua:loanResolved', {
      id: loan.id,
      status: 'rejected',
      message: `❌ ${loan.toName} đã từ chối yêu cầu vay ${formatCoinVi(loan.amount)} Xu.`
    });
    io.to(`myplaylist:${loan.toTelegramId}`).emit('baucua:loanResolved', {
      id: loan.id,
      status: 'rejected',
      message: `Đã từ chối yêu cầu vay Xu từ ${loan.fromName}.`
    });
    return;
  }

  const client = await pool.connect();
  let lenderNewBalance = 0;
  let borrowerNewBalance = 0;

  try {
    await client.query('BEGIN');
    // Khóa 2 hàng ví theo thứ tự telegram_id tăng dần để chống deadlock tuyệt đối.
    const orderedIds = [loan.toTelegramId, loan.fromTelegramId].sort();
    for (const id of orderedIds) {
      await ensureGameWallet(id, client);
    }
    await client.query(`
      SELECT telegram_id
      FROM game_wallets
      WHERE telegram_id = ANY($1::text[])
      ORDER BY telegram_id ASC
      FOR UPDATE
    `, [orderedIds]);

    const debit = await client.query(`
      UPDATE game_wallets
      SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1 AND balance >= $2
      RETURNING balance
    `, [loan.toTelegramId, loan.amount]);

    if (debit.rowCount === 0) {
      await client.query('ROLLBACK');
      clearTimeout(loan.timer);
      pendingCoinLoans.delete(loanId);
      const errorMsg = `Ví bạn không đủ ${formatCoinVi(loan.amount)} Xu để cho ${loan.fromName} vay.`;
      io.to(`myplaylist:${loan.toTelegramId}`).emit('baucua:loanResolved', {
        id: loan.id,
        status: 'failed',
        message: errorMsg
      });
      io.to(`myplaylist:${loan.fromTelegramId}`).emit('baucua:loanResolved', {
        id: loan.id,
        status: 'failed',
        message: `⚠️ ${loan.toName} hiện không đủ Xu để cho vay.`
      });
      return;
    }

    const credit = await client.query(`
      UPDATE game_wallets
      SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1
      RETURNING balance
    `, [loan.fromTelegramId, loan.amount]);

    lenderNewBalance = Number(debit.rows[0].balance) || 0;
    borrowerNewBalance = Number(credit.rows[0].balance) || 0;

    await client.query(`
      INSERT INTO game_coin_debts (lender_telegram_id, borrower_telegram_id, amount, updated_at)
      VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
      ON CONFLICT (lender_telegram_id, borrower_telegram_id)
      DO UPDATE SET
        amount = game_coin_debts.amount + EXCLUDED.amount,
        updated_at = CURRENT_TIMESTAMP
    `, [loan.toTelegramId, loan.fromTelegramId, loan.amount]);

    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw error;
  } finally {
    client.release();
  }

  clearTimeout(loan.timer);
  pendingCoinLoans.delete(loanId);

  const lenderPlayer = bauCuaRoom.players.get(loan.toTelegramId);
  if (lenderPlayer) lenderPlayer.balance = lenderNewBalance;
  const borrowerPlayer = bauCuaRoom.players.get(loan.fromTelegramId);
  if (borrowerPlayer) borrowerPlayer.balance = borrowerNewBalance;

  io.to(`myplaylist:${loan.toTelegramId}`).emit('baucua:wallet', {
    telegramId: loan.toTelegramId,
    balance: lenderNewBalance
  });
  io.to(`myplaylist:${loan.fromTelegramId}`).emit('baucua:wallet', {
    telegramId: loan.fromTelegramId,
    balance: borrowerNewBalance
  });

  io.to(`myplaylist:${loan.toTelegramId}`).emit('baucua:loanResolved', {
    id: loan.id,
    status: 'accepted',
    message: `🤝 Bạn đã chuyển ${formatCoinVi(loan.amount)} Xu cho ${loan.fromName}.`
  });
  io.to(`myplaylist:${loan.fromTelegramId}`).emit('baucua:loanResolved', {
    id: loan.id,
    status: 'accepted',
    message: `💰 ${loan.toName} đã cho bạn vay +${formatCoinVi(loan.amount)} Xu!`
  });

  await emitDebtsSnapshotToUser(loan.toTelegramId);
  await emitDebtsSnapshotToUser(loan.fromTelegramId);
  await broadcastBauCuaRoomState();
}

async function handleBauCuaGiftCoins(socket, payload = {}) {
  const fromTelegramId = String(socket.telegramId || '');
  const toTelegramId = String(payload.targetTelegramId || '').trim();
  const amount = Number.parseInt(payload.amount, 10);
  const noteRaw = String(payload.note ?? '').trim().replace(/\s+/g, ' ');
  const note = Array.from(noteRaw).slice(0, 80).join('');

  if (!bauCuaGameEnabled) {
    socket.emit('baucua:error', { message: '🔒 Game Bầu Cua hiện đang tạm khóa bởi Owner.' });
    return;
  }

  if (!fromTelegramId || !toTelegramId || fromTelegramId === toTelegramId) {
    socket.emit('baucua:error', { message: 'Vui lòng chọn người nhận hợp lệ!' });
    return;
  }

  if (!Number.isInteger(amount) || amount < BAUCUA_GIFT_MIN_AMOUNT || amount > BAUCUA_GIFT_MAX_AMOUNT) {
    socket.emit('baucua:error', {
      message: `Số Xu mỗi lần tặng phải từ ${formatCoinVi(BAUCUA_GIFT_MIN_AMOUNT)} đến tối đa ${formatCoinVi(BAUCUA_GIFT_MAX_AMOUNT)} Xu.`
    });
    return;
  }

  const targetOnline = onlineUsers.has(toTelegramId) || bauCuaRoom.players.has(toTelegramId);
  if (!targetOnline) {
    socket.emit('baucua:error', { message: 'Người chơi này hiện không còn online trong phòng.' });
    return;
  }

  const profiles = await fetchTelegramUserProfiles([fromTelegramId, toTelegramId]);
  const fromName = profiles.get(fromTelegramId)?.name || 'Thành viên';
  const toName = profiles.get(toTelegramId)?.name || 'Thành viên';

  const client = await pool.connect();
  let senderNewBalance = 0;
  let receiverNewBalance = 0;

  try {
    await client.query('BEGIN');
    // Khóa 2 hàng ví theo thứ tự telegram_id tăng dần để chống deadlock.
    const orderedIds = [fromTelegramId, toTelegramId].sort();
    for (const id of orderedIds) {
      await ensureGameWallet(id, client);
    }
    await client.query(`
      SELECT telegram_id
      FROM game_wallets
      WHERE telegram_id = ANY($1::text[])
      ORDER BY telegram_id ASC
      FOR UPDATE
    `, [orderedIds]);

    const debit = await client.query(`
      UPDATE game_wallets
      SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1 AND balance >= $2
      RETURNING balance
    `, [fromTelegramId, amount]);

    if (debit.rowCount === 0) {
      await client.query('ROLLBACK');
      socket.emit('baucua:error', {
        message: `Ví bạn không đủ ${formatCoinVi(amount)} Xu để tặng cho ${toName}!`
      });
      return;
    }

    const credit = await client.query(`
      UPDATE game_wallets
      SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1
      RETURNING balance
    `, [toTelegramId, amount]);

    senderNewBalance = Math.max(0, Number(debit.rows[0].balance) || 0);
    receiverNewBalance = Math.max(0, Number(credit.rows[0].balance) || 0);

    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw error;
  } finally {
    client.release();
  }

  const senderPlayer = bauCuaRoom.players.get(fromTelegramId);
  if (senderPlayer) senderPlayer.balance = senderNewBalance;
  const receiverPlayer = bauCuaRoom.players.get(toTelegramId);
  if (receiverPlayer) receiverPlayer.balance = receiverNewBalance;

  io.to(`myplaylist:${fromTelegramId}`).emit('baucua:wallet', {
    telegramId: fromTelegramId,
    balance: senderNewBalance
  });
  io.to(`myplaylist:${toTelegramId}`).emit('baucua:wallet', {
    telegramId: toTelegramId,
    balance: receiverNewBalance
  });

  io.to(`myplaylist:${fromTelegramId}`).emit('baucua:toast', {
    type: 'success',
    message: `💝 Bạn đã tặng ${formatCoinVi(amount)} Xu cho ${toName}!`
  });
  io.to(`myplaylist:${toTelegramId}`).emit('baucua:toast', {
    type: 'success',
    message: note
      ? `💝 ${fromName} vừa tặng bạn +${formatCoinVi(amount)} Xu: "${note}"`
      : `💝 ${fromName} vừa tặng bạn +${formatCoinVi(amount)} Xu!`
  });
  io.to(`myplaylist:${toTelegramId}`).emit('baucua:giftReceived', {
    fromTelegramId,
    fromName,
    amount,
    note,
    balance: receiverNewBalance
  });

  await broadcastBauCuaRoomState();
}

async function handleBauCuaDailyCheckin(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;

  await ensureGameWallet(telegramId);
  const todayKey = getVietnamDateKey();

  const res = await pool.query(`
    UPDATE game_wallets
    SET
      balance = balance + $2,
      last_checkin_date = $3,
      updated_at = CURRENT_TIMESTAMP
    WHERE telegram_id = $1 AND (last_checkin_date IS NULL OR last_checkin_date <> $3)
    RETURNING
      balance,
      matches_won AS "matchesWon",
      last_relief_at AS "lastReliefAt",
      last_checkin_date AS "lastCheckinDate"
  `, [telegramId, BAUCUA_DAILY_CHECKIN_AMOUNT, todayKey]);

  if (res.rowCount === 0) {
    const freshWallet = await ensureGameWallet(telegramId);
    io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
      telegramId,
      balance: freshWallet.balance,
      matchesWon: freshWallet.matchesWon,
      lastReliefAt: freshWallet.lastReliefAt,
      lastCheckinDate: freshWallet.lastCheckinDate,
      checkedInToday: true
    });
    socket.emit('baucua:dailyCheckinResult', {
      ok: false,
      alreadyCheckedIn: true,
      message: `Hôm nay bạn đã điểm danh nhận ${formatCoinVi(BAUCUA_DAILY_CHECKIN_AMOUNT)} Xu rồi! Quay lại vào ngày mai nhé.`
    });
    return;
  }

  const row = res.rows[0];
  const newBalance = Math.max(0, Number(row.balance) || 0);
  const matchesWon = Number(row.matchesWon) || 0;
  const lastReliefAt = row.lastReliefAt ? new Date(row.lastReliefAt).getTime() : null;
  const player = bauCuaRoom.players.get(telegramId);
  if (player) player.balance = newBalance;

  io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
    telegramId,
    balance: newBalance,
    matchesWon,
    lastReliefAt,
    lastCheckinDate: todayKey,
    checkedInToday: true
  });
  socket.emit('baucua:dailyCheckinResult', {
    ok: true,
    amount: BAUCUA_DAILY_CHECKIN_AMOUNT,
    balance: newBalance,
    message: `📅 Điểm danh thành công! Bạn nhận được +${formatCoinVi(BAUCUA_DAILY_CHECKIN_AMOUNT)} Xu!`
  });
  await broadcastBauCuaRoomState();
}

async function buildDebtsSnapshotForUser(telegramId) {
  const id = String(telegramId || '').trim();
  if (!id) return { owedToMe: [], iOwe: [], incomingCollects: [] };

  const res = await pool.query(`
    SELECT
      lender_telegram_id AS "lenderId",
      borrower_telegram_id AS "borrowerId",
      amount
    FROM game_coin_debts
    WHERE amount > 0 AND (lender_telegram_id = $1 OR borrower_telegram_id = $1)
    ORDER BY amount DESC, updated_at DESC
  `, [id]);

  const relatedIds = [];
  for (const row of res.rows) {
    relatedIds.push(row.lenderId, row.borrowerId);
  }
  const profilesMap = await fetchTelegramUserProfiles(relatedIds);

  const owedToMe = [];
  const iOwe = [];
  for (const row of res.rows) {
    const amount = Math.max(0, Number(row.amount) || 0);
    if (amount <= 0) continue;
    if (String(row.lenderId) === id) {
      const p = profilesMap.get(String(row.borrowerId));
      owedToMe.push({
        telegramId: String(row.borrowerId),
        name: p?.name || 'Người chơi',
        avatarUrl: p?.avatarUrl || null,
        amount
      });
    } else if (String(row.borrowerId) === id) {
      const p = profilesMap.get(String(row.lenderId));
      iOwe.push({
        telegramId: String(row.lenderId),
        name: p?.name || 'Người chơi',
        avatarUrl: p?.avatarUrl || null,
        amount
      });
    }
  }

  const incomingCollects = [];
  for (const req of pendingDebtCollects.values()) {
    if (req.borrowerTelegramId === id) {
      incomingCollects.push({
        id: req.id,
        lenderTelegramId: req.lenderTelegramId,
        lenderName: req.lenderName,
        amount: req.amount,
        note: req.note,
        expiresAt: req.expiresAt
      });
    }
  }

  return { owedToMe, iOwe, incomingCollects };
}

async function emitDebtsSnapshotToUser(telegramId) {
  const id = String(telegramId || '').trim();
  if (!id) return;
  const snapshot = await buildDebtsSnapshotForUser(id);
  io.to(`myplaylist:${id}`).emit('baucua:debtsSnapshot', snapshot);
}

async function handleBauCuaGetDebts(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;
  socket.emit('baucua:debtsSnapshot', await buildDebtsSnapshotForUser(telegramId));
  socket.emit('baucua:danmakuHistory', getActiveBauCuaDanmakuHistory());
  socket.emit('caro:lobby', buildCaroLobbyPayload());
  const userCaroTable = findCaroTableByUser(telegramId);
  if (userCaroTable) {
    socket.emit('caro:tableState', buildCaroTablePayload(userCaroTable));
  }
  emitTienLenPersonalSnapshot(socket);
}

async function settleDebtRepayment({ borrowerId, lenderId, requestedAmount }) {
  const client = await pool.connect();
  let borrowerBalance = 0;
  let lenderBalance = 0;
  let actualPaid = 0;
  let remainingDebt = 0;

  try {
    await client.query('BEGIN');
    const orderedIds = [borrowerId, lenderId].sort();
    for (const id of orderedIds) {
      await ensureGameWallet(id, client);
    }
    await client.query(`
      SELECT telegram_id
      FROM game_wallets
      WHERE telegram_id = ANY($1::text[])
      ORDER BY telegram_id ASC
      FOR UPDATE
    `, [orderedIds]);

    const debtRes = await client.query(`
      SELECT amount
      FROM game_coin_debts
      WHERE lender_telegram_id = $1 AND borrower_telegram_id = $2
      FOR UPDATE
    `, [lenderId, borrowerId]);

    const currentDebt = Math.max(0, Number(debtRes.rows[0]?.amount) || 0);
    if (currentDebt <= 0) {
      await client.query('ROLLBACK');
      return { ok: false, message: 'Khoản nợ này đã được thanh toán xong trước đó.' };
    }

    actualPaid = Math.min(currentDebt, Math.max(1, Math.floor(Number(requestedAmount) || 0)));

    const debit = await client.query(`
      UPDATE game_wallets
      SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1 AND balance >= $2
      RETURNING balance
    `, [borrowerId, actualPaid]);

    if (debit.rowCount === 0) {
      await client.query('ROLLBACK');
      return { ok: false, message: `Ví không đủ ${formatCoinVi(actualPaid)} Xu để trả nợ!` };
    }

    const credit = await client.query(`
      UPDATE game_wallets
      SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1
      RETURNING balance
    `, [lenderId, actualPaid]);

    remainingDebt = Math.max(0, currentDebt - actualPaid);
    if (remainingDebt <= 0) {
      await client.query(`
        DELETE FROM game_coin_debts
        WHERE lender_telegram_id = $1 AND borrower_telegram_id = $2
      `, [lenderId, borrowerId]);
    } else {
      await client.query(`
        UPDATE game_coin_debts
        SET amount = $3, updated_at = CURRENT_TIMESTAMP
        WHERE lender_telegram_id = $1 AND borrower_telegram_id = $2
      `, [lenderId, borrowerId, remainingDebt]);
    }

    borrowerBalance = Math.max(0, Number(debit.rows[0].balance) || 0);
    lenderBalance = Math.max(0, Number(credit.rows[0].balance) || 0);

    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw error;
  } finally {
    client.release();
  }

  const borrowerPlayer = bauCuaRoom.players.get(borrowerId);
  if (borrowerPlayer) borrowerPlayer.balance = borrowerBalance;
  const lenderPlayer = bauCuaRoom.players.get(lenderId);
  if (lenderPlayer) lenderPlayer.balance = lenderBalance;

  io.to(`myplaylist:${borrowerId}`).emit('baucua:wallet', {
    telegramId: borrowerId,
    balance: borrowerBalance
  });
  io.to(`myplaylist:${lenderId}`).emit('baucua:wallet', {
    telegramId: lenderId,
    balance: lenderBalance
  });

  await emitDebtsSnapshotToUser(borrowerId);
  await emitDebtsSnapshotToUser(lenderId);
  if (borrowerPlayer || lenderPlayer) {
    await broadcastBauCuaRoomState();
  }

  return { ok: true, actualPaid, remainingDebt };
}

async function handleBauCuaDebtCollectRequest(socket, payload = {}) {
  const lenderTelegramId = String(socket.telegramId || '');
  if (!lenderTelegramId) return;

  const borrowerTelegramId = String(payload.borrowerTelegramId || '').trim();
  const amount = Math.floor(Number(payload.amount || 0));
  const note = String(payload.note || '').trim().slice(0, 80);

  if (!borrowerTelegramId || borrowerTelegramId === lenderTelegramId) {
    socket.emit('baucua:error', { message: 'Người bị đòi nợ không hợp lệ.' });
    return;
  }
  if (!Number.isInteger(amount) || amount < 1) {
    socket.emit('baucua:error', { message: 'Số Xu muốn đòi phải từ 1 Xu trở lên.' });
    return;
  }

  const debtRes = await pool.query(`
    SELECT amount
    FROM game_coin_debts
    WHERE lender_telegram_id = $1 AND borrower_telegram_id = $2
    LIMIT 1
  `, [lenderTelegramId, borrowerTelegramId]);
  const currentDebt = Math.max(0, Number(debtRes.rows[0]?.amount) || 0);
  if (currentDebt <= 0) {
    socket.emit('baucua:error', { message: 'Người này hiện không còn nợ bạn.' });
    return;
  }
  if (amount > currentDebt) {
    socket.emit('baucua:error', { message: `Người này chỉ đang nợ bạn ${formatCoinVi(currentDebt)} Xu.` });
    return;
  }

  for (const existing of pendingDebtCollects.values()) {
    if (existing.lenderTelegramId === lenderTelegramId && existing.borrowerTelegramId === borrowerTelegramId) {
      socket.emit('baucua:error', { message: 'Bạn vừa gửi lời nhắc đòi nợ tới người này rồi, vui lòng đợi phản hồi.' });
      return;
    }
  }

  const profiles = await fetchTelegramUserProfiles([lenderTelegramId, borrowerTelegramId]);
  const lenderName = profiles.get(lenderTelegramId)?.name || 'Chủ nợ';
  const borrowerName = profiles.get(borrowerTelegramId)?.name || 'Người chơi';

  const collectId = crypto.randomUUID();
  const expiresAt = Date.now() + BAUCUA_LOAN_TTL_MS;
  const timer = setTimeout(() => {
    const req = pendingDebtCollects.get(collectId);
    if (!req) return;
    pendingDebtCollects.delete(collectId);
    emitDebtsSnapshotToUser(req.borrowerTelegramId).catch(() => {});
  }, BAUCUA_LOAN_TTL_MS);

  const reqObj = {
    id: collectId,
    lenderTelegramId,
    lenderName,
    borrowerTelegramId,
    borrowerName,
    amount,
    note,
    createdAt: Date.now(),
    expiresAt,
    timer
  };
  pendingDebtCollects.set(collectId, reqObj);

  await emitDebtsSnapshotToUser(borrowerTelegramId);
  io.to(`myplaylist:${borrowerTelegramId}`).emit('baucua:toast', {
    type: 'info',
    message: `📒 ${lenderName} nhắc trả ${formatCoinVi(amount)} Xu tiền nợ!`
  });
  socket.emit('baucua:toast', {
    type: 'success',
    message: `📨 Đã gửi lời nhắc đòi ${formatCoinVi(amount)} Xu tới ${borrowerName}.`
  });
}

async function handleBauCuaDebtCollectRespond(socket, payload = {}) {
  const borrowerId = String(socket.telegramId || '');
  const collectId = String(payload.collectId || '').trim();
  const accept = payload.accept === true;

  const req = pendingDebtCollects.get(collectId);
  if (!req) {
    await emitDebtsSnapshotToUser(borrowerId);
    socket.emit('baucua:error', { message: 'Phiếu đòi nợ đã hết hạn hoặc đã xử lý.' });
    return;
  }
  if (req.borrowerTelegramId !== borrowerId) {
    socket.emit('baucua:error', { message: 'Bạn không phải người nhận phiếu đòi nợ này.' });
    return;
  }

  if (!accept) {
    clearTimeout(req.timer);
    pendingDebtCollects.delete(collectId);
    await emitDebtsSnapshotToUser(borrowerId);
    io.to(`myplaylist:${req.lenderTelegramId}`).emit('baucua:toast', {
      type: 'info',
      message: `⏳ ${req.borrowerName} tạm thời chưa trả khoản ${formatCoinVi(req.amount)} Xu.`
    });
    socket.emit('baucua:toast', { type: 'info', message: 'Đã từ chối trả ngay lúc này.' });
    return;
  }

  const res = await settleDebtRepayment({
    borrowerId: req.borrowerTelegramId,
    lenderId: req.lenderTelegramId,
    requestedAmount: req.amount
  });

  clearTimeout(req.timer);
  pendingDebtCollects.delete(collectId);

  if (!res.ok) {
    await emitDebtsSnapshotToUser(borrowerId);
    socket.emit('baucua:error', { message: res.message });
    return;
  }

  await emitDebtsSnapshotToUser(borrowerId);

  io.to(`myplaylist:${req.lenderTelegramId}`).emit('baucua:toast', {
    type: 'success',
    message: `💰 ${req.borrowerName} vừa trả bạn +${formatCoinVi(res.actualPaid)} Xu!`
  });
  socket.emit('baucua:toast', {
    type: 'success',
    message: `✅ Đã trả ${formatCoinVi(res.actualPaid)} Xu cho ${req.lenderName}!`
  });
}

async function handleBauCuaDebtRepay(socket, payload = {}) {
  const borrowerId = String(socket.telegramId || '');
  const lenderId = String(payload.lenderTelegramId || '').trim();
  const amount = Math.floor(Number(payload.amount || 0));

  if (!borrowerId || !lenderId || lenderId === borrowerId) {
    socket.emit('baucua:error', { message: 'Chủ nợ không hợp lệ.' });
    return;
  }
  if (!Number.isInteger(amount) || amount < 1) {
    socket.emit('baucua:error', { message: 'Số Xu muốn trả phải từ 1 Xu trở lên.' });
    return;
  }

  const profiles = await fetchTelegramUserProfiles([borrowerId, lenderId]);
  const borrowerName = profiles.get(borrowerId)?.name || 'Người chơi';
  const lenderName = profiles.get(lenderId)?.name || 'Chủ nợ';

  const res = await settleDebtRepayment({
    borrowerId,
    lenderId,
    requestedAmount: amount
  });

  if (!res.ok) {
    socket.emit('baucua:error', { message: res.message });
    return;
  }

  io.to(`myplaylist:${lenderId}`).emit('baucua:toast', {
    type: 'success',
    message: `💰 ${borrowerName} vừa chủ động trả nợ +${formatCoinVi(res.actualPaid)} Xu!`
  });
  socket.emit('baucua:toast', {
    type: 'success',
    message: res.remainingDebt === 0
      ? `🎉 Đã trả sạch ${formatCoinVi(res.actualPaid)} Xu cho ${lenderName}!`
      : `✅ Đã trả ${formatCoinVi(res.actualPaid)} Xu cho ${lenderName} (còn nợ ${formatCoinVi(res.remainingDebt)} Xu).`
  });
}

async function handleBauCuaSetEnabled(socket, payload = {}) {
  if (socket.adminRole !== 'owner') {
    socket.emit('baucua:error', { message: 'Chỉ Owner mới có quyền bật hoặc tắt Game!' });
    return;
  }

  const nextEnabled = payload.enabled === true;
  bauCuaGameEnabled = nextEnabled;

  await pool.query(`
    INSERT INTO game_global_state (key, value_json, updated_at)
    VALUES ('baucua_enabled', $1::jsonb, CURRENT_TIMESTAMP)
    ON CONFLICT (key)
    DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = CURRENT_TIMESTAMP
  `, [JSON.stringify({ enabled: nextEnabled })]);

  if (!nextEnabled) {
    clearBauCuaPhaseTimer();
    const refundedUsers = [];

    if (bauCuaRoom.phase === 'betting') {
      for (const player of bauCuaRoom.players.values()) {
        const refund = getPlayerBetTotal(player);
        if (refund > 0) {
          const creditRes = await pool.query(`
            UPDATE game_wallets
            SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP
            WHERE telegram_id = $1
            RETURNING balance, matches_won AS "matchesWon"
          `, [player.telegramId, refund]);
          refundedUsers.push({
            telegramId: player.telegramId,
            refund,
            balance: Math.max(0, Number(creditRes.rows[0]?.balance) || player.balance),
            matchesWon: Number(creditRes.rows[0]?.matchesWon) || 0
          });
        }
      }
    }

    bauCuaRoom.players.clear();
    bauCuaRoom.hostTelegramId = null;
    bauCuaRoom.phase = 'lobby';
    bauCuaRoom.round = 0;
    bauCuaRoom.dice = [];
    bauCuaRoom.history = [];
    bauCuaRoom.podium = [];
    bauCuaRoom.timerShortenedThisRound = false;

    for (const loan of pendingCoinLoans.values()) {
      clearTimeout(loan.timer);
    }
    pendingCoinLoans.clear();
    for (const req of pendingDebtCollects.values()) {
      clearTimeout(req.timer);
    }
    pendingDebtCollects.clear();
    bauCuaRecentDanmaku.length = 0;
    io.to(COMMUNITY_CHAT_ROOM).emit('baucua:loansSnapshot', {
      incomingLoans: [],
      outgoingLoan: null
    });

    for (const item of refundedUsers) {
      io.to(`myplaylist:${item.telegramId}`).emit('baucua:wallet', {
        telegramId: item.telegramId,
        balance: item.balance,
        matchesWon: item.matchesWon
      });
    }

    await refundAndResetAllCaroTables();
    await refundAndResetTienLenRoom();
    await refundAndResetPetRaceRoom();
    await broadcastBauCuaRoomState();
  }

  io.to(COMMUNITY_CHAT_ROOM).emit('baucua:gameEnabledChanged', {
    enabled: nextEnabled,
    stoppedByOwner: !nextEnabled
  });
}

// ==================== COMMUNITY GAME: CỜ CARO 1V1 (15x15, CƯỢC XU) ====================
const CARO_BOARD_SIZE = 15;
const CARO_CELL_COUNT = CARO_BOARD_SIZE * CARO_BOARD_SIZE;
const CARO_TURN_DURATION_MS = 30 * 1000;
const CARO_MAX_TABLES = 20;
const CARO_MIN_BET = 10;

const caroTables = new Map(); // tableId -> tableObj
let caroMutationQueue = Promise.resolve();
function enqueueCaroMutation(task) {
  const run = caroMutationQueue.then(task, task);
  caroMutationQueue = run.catch(() => {});
  return run;
}

function findCaroTableByUser(telegramId) {
  const id = String(telegramId || '');
  if (!id) return null;
  for (const table of caroTables.values()) {
    if (table.players.X?.telegramId === id || table.players.O?.telegramId === id) {
      return table;
    }
  }
  return null;
}

function findCaroTableBySpectator(telegramId) {
  const id = String(telegramId || '');
  if (!id) return null;
  for (const table of caroTables.values()) {
    if (table.spectators?.has(id)) return table;
  }
  return null;
}

function findCaroTableForMember(telegramId) {
  return findCaroTableByUser(telegramId) || findCaroTableBySpectator(telegramId);
}

function removeSpectatorFromAllCaroTables(telegramId) {
  const id = String(telegramId || '');
  if (!id) return null;
  for (const table of caroTables.values()) {
    if (table.spectators?.has(id)) {
      table.spectators.delete(id);
      return table;
    }
  }
  return null;
}

function getCaroPlayerMark(table, telegramId) {
  const id = String(telegramId || '');
  if (table.players.X?.telegramId === id) return 'X';
  if (table.players.O?.telegramId === id) return 'O';
  return null;
}

function clearCaroTurnTimer(table) {
  if (table.turnTimer) {
    clearTimeout(table.turnTimer);
    table.turnTimer = null;
  }
  table.turnEndsAt = null;
  table.turnToken = (table.turnToken || 0) + 1;
}

function buildCaroLobbyPayload() {
  const tables = Array.from(caroTables.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(t => ({
      id: t.id,
      hostTelegramId: t.hostTelegramId,
      hostName: t.players.X?.telegramId === t.hostTelegramId
        ? t.players.X.name
        : (t.players.O?.name || 'Chủ bàn'),
      betAmount: t.betAmount,
      status: t.status,
      roundNumber: t.roundNumber,
      playerCount: (t.players.X ? 1 : 0) + (t.players.O ? 1 : 0),
      spectatorCount: t.spectators ? t.spectators.size : 0,
      players: {
        X: t.players.X ? { telegramId: t.players.X.telegramId, name: t.players.X.name, avatarUrl: t.players.X.avatarUrl } : null,
        O: t.players.O ? { telegramId: t.players.O.telegramId, name: t.players.O.name, avatarUrl: t.players.O.avatarUrl } : null
      }
    }));
  return { tables, serverNow: Date.now() };
}

function buildCaroTablePayload(table) {
  if (!table) return null;
  return {
    id: table.id,
    hostTelegramId: table.hostTelegramId,
    betAmount: table.betAmount,
    pot: table.pot,
    boardSize: CARO_BOARD_SIZE,
    status: table.status,
    roundNumber: table.roundNumber,
    turn: table.turn,
    turnEndsAt: table.turnEndsAt,
    paused: Boolean(table.paused),
    pausedByName: table.pausedByName || null,
    remainingTurnMs: table.remainingTurnMs ?? null,
    serverNow: Date.now(),
    lastMove: table.lastMove,
    winningCells: table.winningCells || [],
    winnerMark: table.winnerMark || null,
    winReason: table.winReason || null,
    board: [...table.board],
    spectators: Array.from((table.spectators || new Map()).values()).map(s => ({
      telegramId: s.telegramId,
      name: s.name
    })),
    messages: Array.isArray(table.messages) ? [...table.messages] : [],
    players: {
      X: table.players.X ? { ...table.players.X } : null,
      O: table.players.O ? { ...table.players.O } : null
    }
  };
}

function broadcastCaroLobby() {
  io.to(COMMUNITY_CHAT_ROOM).emit('caro:lobby', buildCaroLobbyPayload());
}

function emitCaroTableState(table) {
  const payload = buildCaroTablePayload(table);
  if (table.players.X) {
    io.to(`myplaylist:${table.players.X.telegramId}`).emit('caro:tableState', payload);
  }
  if (table.players.O) {
    io.to(`myplaylist:${table.players.O.telegramId}`).emit('caro:tableState', payload);
  }
  if (table.spectators) {
    for (const spectatorId of table.spectators.keys()) {
      io.to(`myplaylist:${spectatorId}`).emit('caro:tableState', payload);
    }
  }
}

function emitCaroChatMessage(table, msg) {
  if (table.players.X) {
    io.to(`myplaylist:${table.players.X.telegramId}`).emit('caro:chatMessage', msg);
  }
  if (table.players.O) {
    io.to(`myplaylist:${table.players.O.telegramId}`).emit('caro:chatMessage', msg);
  }
  if (table.spectators) {
    for (const spectatorId of table.spectators.keys()) {
      io.to(`myplaylist:${spectatorId}`).emit('caro:chatMessage', msg);
    }
  }
}

/**
 * Luật Cờ Caro Việt Nam: đủ >= 5 quân liên tiếp theo 1 trong 4 hướng,
 * VÀ KHÔNG bị quân đối thủ chặn ở cả 2 đầu.
 */
function checkCaroWin(board, row, col, mark) {
  const opponent = mark === 'X' ? 'O' : 'X';
  const directions = [
    [0, 1],  // ngang
    [1, 0],  // dọc
    [1, 1],  // chéo chính
    [1, -1]  // chéo phụ
  ];

  for (const [dr, dc] of directions) {
    const line = [row * CARO_BOARD_SIZE + col];

    let r = row - dr;
    let c = col - dc;
    while (r >= 0 && r < CARO_BOARD_SIZE && c >= 0 && c < CARO_BOARD_SIZE && board[r * CARO_BOARD_SIZE + c] === mark) {
      line.unshift(r * CARO_BOARD_SIZE + c);
      r -= dr;
      c -= dc;
    }
    const blockedBefore =
      r >= 0 && r < CARO_BOARD_SIZE && c >= 0 && c < CARO_BOARD_SIZE &&
      board[r * CARO_BOARD_SIZE + c] === opponent;

    r = row + dr;
    c = col + dc;
    while (r >= 0 && r < CARO_BOARD_SIZE && c >= 0 && c < CARO_BOARD_SIZE && board[r * CARO_BOARD_SIZE + c] === mark) {
      line.push(r * CARO_BOARD_SIZE + c);
      r += dr;
      c += dc;
    }
    const blockedAfter =
      r >= 0 && r < CARO_BOARD_SIZE && c >= 0 && c < CARO_BOARD_SIZE &&
      board[r * CARO_BOARD_SIZE + c] === opponent;

    if (line.length >= 5 && !(blockedBefore && blockedAfter)) {
      return line;
    }
  }
  return null;
}

function scheduleCaroTurnTimeout(table, durationMs = CARO_TURN_DURATION_MS) {
  clearCaroTurnTimer(table);
  const safeDuration = Math.max(1000, Number(durationMs) || CARO_TURN_DURATION_MS);
  const token = table.turnToken;
  table.paused = false;
  table.pausedBy = null;
  table.pausedByName = null;
  table.remainingTurnMs = null;
  table.turnEndsAt = Date.now() + safeDuration;
  table.turnTimer = setTimeout(() => {
    table.turnTimer = null;
    enqueueCaroMutation(async () => {
      if (!caroTables.has(table.id)) return;
      if (table.status !== 'playing' || table.paused || table.turnToken !== token) return;
      const pm = table.pendingMove;
      if (pm && pm.mark === table.turn) {
        const idx = pm.row * CARO_BOARD_SIZE + pm.col;
        if (idx >= 0 && idx < CARO_CELL_COUNT && table.board[idx] === null) {
          await applyCaroMove(table, pm.mark, pm.row, pm.col);
          return;
        }
      }
      const loserMark = table.turn;
      const winnerMark = loserMark === 'X' ? 'O' : 'X';
      await finishCaroRound(table, {
        winnerMark,
        winningCells: [],
        winReason: 'timeout'
      });
    }).catch(err => console.error('❌ Caro timeout error:', err));
  }, safeDuration);
}

async function applyCaroMove(table, mark, row, col) {
  const idx = row * CARO_BOARD_SIZE + col;
  table.board[idx] = mark;
  table.lastMove = idx;
  table.pendingMove = null;

  const winCells = checkCaroWin(table.board, row, col, mark);
  if (winCells) {
    await finishCaroRound(table, {
      winnerMark: mark,
      winningCells: winCells,
      winReason: 'five_in_a_row'
    });
    return;
  }

  if (table.board.every(cell => cell !== null)) {
    await finishCaroRound(table, {
      winnerMark: null,
      winningCells: [],
      winReason: 'draw'
    });
    return;
  }

  table.turn = mark === 'X' ? 'O' : 'X';
  scheduleCaroTurnTimeout(table);
  emitCaroTableState(table);
}

async function finishCaroRound(table, { winnerMark = null, winningCells = [], winReason = 'five_in_a_row' }) {
  clearCaroTurnTimer(table);
  table.paused = false;
  table.pausedBy = null;
  table.pausedByName = null;
  table.remainingTurnMs = null;
  table.pendingMove = null;
  const pot = Number(table.pot) || 0;
  table.pot = 0;
  table.status = 'finished';
  table.winnerMark = winnerMark;
  table.winningCells = winningCells;
  table.winReason = winReason;
  if (table.players.X) table.players.X.ready = false;
  if (table.players.O) table.players.O.ready = false;

  const pX = table.players.X;
  const pO = table.players.O;

  if (winnerMark && table.players[winnerMark]) {
    const winner = table.players[winnerMark];
    const loser = table.players[winnerMark === 'X' ? 'O' : 'X'];
    winner.wins = (Number(winner.wins) || 0) + 1;

    if (pot > 0) {
      const creditRes = await pool.query(`
        UPDATE game_wallets
        SET balance = balance + $2, total_won = total_won + $3, updated_at = CURRENT_TIMESTAMP
        WHERE telegram_id = $1
        RETURNING balance, matches_won AS "matchesWon"
      `, [winner.telegramId, pot, Math.floor(pot / 2)]);
      const newBal = Math.max(0, Number(creditRes.rows[0]?.balance) || 0);
      winner.balance = newBal;
      io.to(`myplaylist:${winner.telegramId}`).emit('baucua:wallet', {
        telegramId: winner.telegramId,
        balance: newBal,
        matchesWon: Number(creditRes.rows[0]?.matchesWon) || 0
      });
    }

    const reasonText =
      winReason === 'timeout' ? ' (đối thủ hết giờ)' :
      winReason === 'surrender' ? ' (đối thủ đầu hàng)' :
      winReason === 'leave' ? ' (đối thủ rời bàn)' : '';

    io.to(`myplaylist:${winner.telegramId}`).emit('baucua:toast', {
      type: 'success',
      message: pot > 0
        ? `🏆 Bạn thắng ván Caro${reasonText}! Nhận +${formatCoinVi(pot)} Xu!`
        : `🏆 Bạn thắng ván Caro${reasonText}!`
    });
    if (loser) {
      io.to(`myplaylist:${loser.telegramId}`).emit('baucua:toast', {
        type: 'info',
        message: `😢 Bạn thua ván Caro${reasonText}.`
      });
    }
  } else {
    // Hòa -> hoàn cược
    const refund = Math.floor(pot / 2);
    if (refund > 0) {
      for (const p of [pX, pO].filter(Boolean)) {
        const creditRes = await pool.query(`
          UPDATE game_wallets
          SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP
          WHERE telegram_id = $1
          RETURNING balance, matches_won AS "matchesWon"
        `, [p.telegramId, refund]);
        const newBal = Math.max(0, Number(creditRes.rows[0]?.balance) || 0);
        p.balance = newBal;
        io.to(`myplaylist:${p.telegramId}`).emit('baucua:wallet', {
          telegramId: p.telegramId,
          balance: newBal,
          matchesWon: Number(creditRes.rows[0]?.matchesWon) || 0
        });
      }
    }
    for (const p of [pX, pO].filter(Boolean)) {
      io.to(`myplaylist:${p.telegramId}`).emit('baucua:toast', {
        type: 'info',
        message: refund > 0
          ? `🤝 Ván Caro hòa! Đã hoàn lại ${formatCoinVi(refund)} Xu.`
          : '🤝 Ván Caro hòa!'
      });
    }
  }

  emitCaroTableState(table);
  broadcastCaroLobby();
}

async function refundAndResetAllCaroTables() {
  for (const table of caroTables.values()) {
    clearCaroTurnTimer(table);
    if (table.status === 'playing' && table.pot > 0) {
      const refund = Math.floor(table.pot / 2);
      for (const p of [table.players.X, table.players.O].filter(Boolean)) {
        if (refund > 0) {
          const creditRes = await pool.query(`
            UPDATE game_wallets
            SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP
            WHERE telegram_id = $1
            RETURNING balance, matches_won AS "matchesWon"
          `, [p.telegramId, refund]);
          io.to(`myplaylist:${p.telegramId}`).emit('baucua:wallet', {
            telegramId: p.telegramId,
            balance: Math.max(0, Number(creditRes.rows[0]?.balance) || 0),
            matchesWon: Number(creditRes.rows[0]?.matchesWon) || 0
          });
        }
      }
    }
    if (table.players.X) io.to(`myplaylist:${table.players.X.telegramId}`).emit('caro:tableState', null);
    if (table.players.O) io.to(`myplaylist:${table.players.O.telegramId}`).emit('caro:tableState', null);
    if (table.spectators) {
      for (const specId of table.spectators.keys()) {
        io.to(`myplaylist:${specId}`).emit('caro:tableState', null);
      }
      table.spectators.clear();
    }
  }
  caroTables.clear();
  broadcastCaroLobby();
}

async function handleCaroCreateTable(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;
  if (!bauCuaGameEnabled) {
    socket.emit('baucua:error', { message: '🔒 Game hiện đang tạm khóa bởi Owner.' });
    return;
  }
  if (findCaroTableByUser(telegramId)) {
    socket.emit('baucua:error', { message: 'Bạn đang ở trong một bàn Cờ Caro khác rồi.' });
    return;
  }
  if (caroTables.size >= CARO_MAX_TABLES) {
    socket.emit('baucua:error', { message: `Hiện đã đạt tối đa ${CARO_MAX_TABLES} bàn Caro.` });
    return;
  }

  const wallet = await ensureGameWallet(telegramId);
  const betAmount = Math.floor(Number(payload.betAmount ?? 0));
  if (!Number.isFinite(betAmount) || (betAmount !== 0 && betAmount < CARO_MIN_BET)) {
    socket.emit('baucua:error', { message: `Mức cược phải là 0 Xu (chơi vui) hoặc từ ${CARO_MIN_BET} Xu trở lên.` });
    return;
  }
  if (betAmount > wallet.balance) {
    socket.emit('baucua:error', {
      message: `Mức cược không được vượt quá số dư ví hiện tại của bạn (${formatCoinVi(wallet.balance)} Xu).`
    });
    return;
  }

  const prevWatched = removeSpectatorFromAllCaroTables(telegramId);
  if (prevWatched && prevWatched.id !== table.id) {
    emitCaroTableState(prevWatched);
  }

  const profiles = await fetchTelegramUserProfiles([telegramId]);
  const profile = profiles.get(telegramId);
  const tableId = crypto.randomBytes(4).toString('hex');

  const table = {
    id: tableId,
    hostTelegramId: telegramId,
    betAmount,
    pot: 0,
    status: 'waiting',
    roundNumber: 0,
    turn: 'X',
    turnEndsAt: null,
    turnTimer: null,
    turnToken: 0,
    paused: false,
    pausedBy: null,
    pausedByName: null,
    remainingTurnMs: null,
    lastMove: null,
    winningCells: [],
    winnerMark: null,
    winReason: null,
    board: new Array(CARO_CELL_COUNT).fill(null),
    spectators: new Map(),
    messages: [],
    createdAt: Date.now(),
    players: {
      X: {
        telegramId,
        name: profile?.name || 'Người chơi',
        avatarUrl: profile?.avatarUrl || null,
        petSpriteUrl: profile?.petSpriteUrl || null,
        petSpriteRows: profile?.petSpriteRows || 6,
        balance: wallet.balance,
        ready: true,
        wins: 0
      },
      O: null
    }
  };

  caroTables.set(tableId, table);
  emitCaroTableState(table);
  broadcastCaroLobby();
}

async function handleCaroJoinTable(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  const tableId = String(payload.tableId || '').trim();
  if (!telegramId || !tableId) return;
  if (!bauCuaGameEnabled) {
    socket.emit('baucua:error', { message: '🔒 Game hiện đang tạm khóa bởi Owner.' });
    return;
  }
  const existing = findCaroTableByUser(telegramId);
  if (existing) {
    if (existing.id === tableId) {
      socket.emit('caro:tableState', buildCaroTablePayload(existing));
      return;
    }
    socket.emit('baucua:error', { message: 'Bạn đang ở trong một bàn Cờ Caro khác rồi.' });
    return;
  }

  const table = caroTables.get(tableId);
  if (!table) {
    socket.emit('baucua:error', { message: 'Bàn Cờ Caro này không còn tồn tại.' });
    broadcastCaroLobby();
    return;
  }
  if (table.players.X && table.players.O) {
    socket.emit('baucua:error', { message: 'Bàn này đã đủ 2 người chơi.' });
    return;
  }

  const wallet = await ensureGameWallet(telegramId);
  if (wallet.balance < table.betAmount) {
    socket.emit('baucua:error', {
      message: `Bạn cần ít nhất ${formatCoinVi(table.betAmount)} Xu để vào bàn này (hiện có ${formatCoinVi(wallet.balance)} Xu).`
    });
    return;
  }

  const prevWatched = removeSpectatorFromAllCaroTables(telegramId);
  if (prevWatched && prevWatched.id !== table.id) {
    emitCaroTableState(prevWatched);
  }

  const profiles = await fetchTelegramUserProfiles([telegramId]);
  const profile = profiles.get(telegramId);
  const slot = !table.players.O ? 'O' : 'X';
  table.players[slot] = {
    telegramId,
    name: profile?.name || 'Người chơi',
    avatarUrl: profile?.avatarUrl || null,
    petSpriteUrl: profile?.petSpriteUrl || null,
    petSpriteRows: profile?.petSpriteRows || 6,
    balance: wallet.balance,
    ready: true,
    wins: 0
  };

  emitCaroTableState(table);
  broadcastCaroLobby();
}

async function handleCaroLeaveTable(socket) {
  const telegramId = String(socket.telegramId || '');
  const table = findCaroTableByUser(telegramId);
  if (!table) {
    socket.emit('caro:tableState', null);
    return;
  }

  const mark = getCaroPlayerMark(table, telegramId);
  if (table.status === 'playing' && mark) {
    const winnerMark = mark === 'X' ? 'O' : 'X';
    await finishCaroRound(table, {
      winnerMark,
      winningCells: [],
      winReason: 'leave'
    });
  }

  if (mark) table.players[mark] = null;
  io.to(`myplaylist:${telegramId}`).emit('caro:tableState', null);

  const remaining = table.players.X || table.players.O;
  if (!remaining) {
    clearCaroTurnTimer(table);
    if (table.spectators) {
      for (const specId of table.spectators.keys()) {
        io.to(`myplaylist:${specId}`).emit('caro:tableState', null);
      }
      table.spectators.clear();
    }
    caroTables.delete(table.id);
  } else {
    if (table.hostTelegramId === telegramId) {
      table.hostTelegramId = remaining.telegramId;
      remaining.ready = true;
    }
    table.status = 'waiting';
    table.board = new Array(CARO_CELL_COUNT).fill(null);
    table.lastMove = null;
    table.winningCells = [];
    table.winnerMark = null;
    table.winReason = null;
    emitCaroTableState(table);
  }
  broadcastCaroLobby();
}

async function handleCaroUpdateBet(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  const table = findCaroTableByUser(telegramId);
  if (!table) return;
  if (table.hostTelegramId !== telegramId) {
    socket.emit('baucua:error', { message: 'Chỉ chủ bàn mới có quyền thay đổi mức cược Xu.' });
    return;
  }
  if (table.status === 'playing') {
    socket.emit('baucua:error', { message: 'Không thể đổi mức cược khi ván đang diễn ra.' });
    return;
  }

  const wallet = await ensureGameWallet(telegramId);
  const betAmount = Math.floor(Number(payload.betAmount ?? 0));
  if (!Number.isFinite(betAmount) || (betAmount !== 0 && betAmount < CARO_MIN_BET)) {
    socket.emit('baucua:error', { message: `Mức cược phải là 0 Xu hoặc từ ${CARO_MIN_BET} Xu trở lên.` });
    return;
  }
  if (betAmount > wallet.balance) {
    socket.emit('baucua:error', {
      message: `Mức cược tối đa là số dư ví hiện tại của chủ bàn (${formatCoinVi(wallet.balance)} Xu).`
    });
    return;
  }

  table.betAmount = betAmount;
  // Reset trạng thái sẵn sàng của khách để xác nhận mức cược mới
  for (const m of ['X', 'O']) {
    if (table.players[m]) {
      table.players[m].ready = table.players[m].telegramId === table.hostTelegramId;
    }
  }

  emitCaroTableState(table);
  broadcastCaroLobby();
  socket.emit('baucua:toast', {
    type: 'success',
    message: `💰 Đã cập nhật mức cược ván mới: ${formatCoinVi(betAmount)} Xu.`
  });
}

async function handleCaroToggleReady(socket) {
  const telegramId = String(socket.telegramId || '');
  const table = findCaroTableByUser(telegramId);
  if (!table || table.status === 'playing') return;
  const mark = getCaroPlayerMark(table, telegramId);
  if (!mark || table.hostTelegramId === telegramId) return;

  const wallet = await ensureGameWallet(telegramId);
  const nextReady = !table.players[mark].ready;
  if (nextReady && wallet.balance < table.betAmount) {
    socket.emit('baucua:error', {
      message: `Ví bạn chỉ còn ${formatCoinVi(wallet.balance)} Xu, không đủ mức cược ${formatCoinVi(table.betAmount)} Xu.`
    });
    return;
  }
  table.players[mark].balance = wallet.balance;
  table.players[mark].ready = nextReady;
  emitCaroTableState(table);
}

async function handleCaroStartRound(socket) {
  const telegramId = String(socket.telegramId || '');
  const table = findCaroTableByUser(telegramId);
  if (!table) return;
  if (!bauCuaGameEnabled) {
    socket.emit('baucua:error', { message: '🔒 Game hiện đang tạm khóa bởi Owner.' });
    return;
  }
  if (table.hostTelegramId !== telegramId) {
    socket.emit('baucua:error', { message: 'Chỉ chủ bàn mới có thể bấm Bắt đầu ván!' });
    return;
  }
  if (table.status === 'playing') {
    socket.emit('baucua:error', { message: 'Ván đấu đang diễn ra rồi!' });
    return;
  }
  if (!table.players.X || !table.players.O) {
    socket.emit('baucua:error', { message: 'Cần đủ 2 người chơi mới có thể bắt đầu!' });
    return;
  }
  const guest = table.players.X.telegramId === table.hostTelegramId ? table.players.O : table.players.X;
  if (!guest.ready) {
    socket.emit('baucua:error', { message: `Đang chờ ${guest.name} bấm Sẵn sàng với mức cược ${formatCoinVi(table.betAmount)} Xu!` });
    return;
  }

  const pX = table.players.X;
  const pO = table.players.O;
  const bet = table.betAmount;

  if (bet > 0) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const orderedIds = [pX.telegramId, pO.telegramId].sort();
      for (const id of orderedIds) await ensureGameWallet(id, client);
      await client.query(`
        SELECT telegram_id FROM game_wallets
        WHERE telegram_id = ANY($1::text[])
        ORDER BY telegram_id ASC
        FOR UPDATE
      `, [orderedIds]);

      const dX = await client.query(`
        UPDATE game_wallets SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
        WHERE telegram_id = $1 AND balance >= $2
        RETURNING balance
      `, [pX.telegramId, bet]);
      if (dX.rowCount === 0) {
        await client.query('ROLLBACK');
        socket.emit('baucua:error', { message: `${pX.name} không đủ ${formatCoinVi(bet)} Xu để bắt đầu ván.` });
        return;
      }

      const dO = await client.query(`
        UPDATE game_wallets SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
        WHERE telegram_id = $1 AND balance >= $2
        RETURNING balance
      `, [pO.telegramId, bet]);
      if (dO.rowCount === 0) {
        await client.query('ROLLBACK');
        socket.emit('baucua:error', { message: `${pO.name} không đủ ${formatCoinVi(bet)} Xu để bắt đầu ván.` });
        return;
      }

      pX.balance = Math.max(0, Number(dX.rows[0].balance) || 0);
      pO.balance = Math.max(0, Number(dO.rows[0].balance) || 0);
      await client.query('COMMIT');
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw error;
    } finally {
      client.release();
    }

    io.to(`myplaylist:${pX.telegramId}`).emit('baucua:wallet', { telegramId: pX.telegramId, balance: pX.balance });
    io.to(`myplaylist:${pO.telegramId}`).emit('baucua:wallet', { telegramId: pO.telegramId, balance: pO.balance });
  }

  table.roundNumber += 1;
  table.pot = bet * 2;
  table.status = 'playing';
  table.board = new Array(CARO_CELL_COUNT).fill(null);
  table.lastMove = null;
  table.pendingMove = null;
  table.winningCells = [];
  table.winnerMark = null;
  table.winReason = null;
  table.turn = table.roundNumber % 2 === 1 ? 'X' : 'O';

  scheduleCaroTurnTimeout(table);
  emitCaroTableState(table);
  broadcastCaroLobby();
}

async function handleCaroPreviewMove(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  const table = findCaroTableByUser(telegramId);
  if (!table || table.status !== 'playing' || table.paused) return;
  const mark = getCaroPlayerMark(table, telegramId);
  if (!mark || table.turn !== mark) return;

  const row = Number.parseInt(payload.row, 10);
  const col = Number.parseInt(payload.col, 10);
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row >= CARO_BOARD_SIZE || col < 0 || col >= CARO_BOARD_SIZE) {
    table.pendingMove = null;
    return;
  }
  const idx = row * CARO_BOARD_SIZE + col;
  if (table.board[idx] !== null) return;
  table.pendingMove = { mark, row, col };
}

async function handleCaroMakeMove(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  const table = findCaroTableByUser(telegramId);
  if (!table || table.status !== 'playing') return;
  if (table.paused) {
    socket.emit('baucua:error', { message: 'Ván cờ đang tạm dừng! Hãy bấm Tiếp tục trước khi đánh.' });
    return;
  }

  const mark = getCaroPlayerMark(table, telegramId);
  if (!mark || table.turn !== mark) {
    socket.emit('baucua:error', { message: 'Chưa tới lượt của bạn!' });
    return;
  }

  const row = Number.parseInt(payload.row, 10);
  const col = Number.parseInt(payload.col, 10);
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row >= CARO_BOARD_SIZE || col < 0 || col >= CARO_BOARD_SIZE) {
    return;
  }
  const idx = row * CARO_BOARD_SIZE + col;
  if (table.board[idx] !== null) {
    socket.emit('baucua:error', { message: 'Ô này đã có quân cờ rồi!' });
    return;
  }

  await applyCaroMove(table, mark, row, col);
}

async function handleCaroSurrender(socket) {
  const telegramId = String(socket.telegramId || '');
  const table = findCaroTableByUser(telegramId);
  if (!table || table.status !== 'playing') return;
  const mark = getCaroPlayerMark(table, telegramId);
  if (!mark) return;
  const winnerMark = mark === 'X' ? 'O' : 'X';
  await finishCaroRound(table, {
    winnerMark,
    winningCells: [],
    winReason: 'surrender'
  });
}

async function handleCaroTogglePause(socket) {
  const telegramId = String(socket.telegramId || '');
  const table = findCaroTableByUser(telegramId);
  if (!table || table.status !== 'playing') return;
  const mark = getCaroPlayerMark(table, telegramId);
  if (!mark) return;

  const actorName = table.players[mark]?.name || 'Người chơi';
  if (!table.paused) {
    const remaining = table.turnEndsAt ? Math.max(1000, table.turnEndsAt - Date.now()) : CARO_TURN_DURATION_MS;
    clearCaroTurnTimer(table);
    table.paused = true;
    table.pausedBy = telegramId;
    table.pausedByName = actorName;
    table.remainingTurnMs = remaining;
    emitCaroTableState(table);
  } else {
    const resumeMs = Math.max(1000, Number(table.remainingTurnMs) || CARO_TURN_DURATION_MS);
    scheduleCaroTurnTimeout(table, resumeMs);
    emitCaroTableState(table);
  }
}

async function handleCaroWatchTable(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  const tableId = String(payload.tableId || '').trim();
  if (!telegramId || !tableId) return;
  if (!bauCuaGameEnabled) {
    socket.emit('baucua:error', { message: '🔒 Game hiện đang tạm khóa bởi Owner.' });
    return;
  }

  const playingTable = findCaroTableByUser(telegramId);
  if (playingTable) {
    socket.emit('caro:tableState', buildCaroTablePayload(playingTable));
    return;
  }

  const table = caroTables.get(tableId);
  if (!table) {
    socket.emit('baucua:error', { message: 'Bàn Cờ Caro này không còn tồn tại.' });
    broadcastCaroLobby();
    return;
  }

  const prevWatched = removeSpectatorFromAllCaroTables(telegramId);
  if (prevWatched && prevWatched.id !== table.id) {
    emitCaroTableState(prevWatched);
  }

  const profiles = await fetchTelegramUserProfiles([telegramId]);
  const profile = profiles.get(telegramId);
  if (!table.spectators) table.spectators = new Map();
  table.spectators.set(telegramId, {
    telegramId,
    name: profile?.name || 'Khán giả',
    avatarUrl: profile?.avatarUrl || null,
    joinedAt: Date.now()
  });

  emitCaroTableState(table);
  broadcastCaroLobby();
}

async function handleCaroLeaveWatch(socket) {
  const telegramId = String(socket.telegramId || '');
  const prevWatched = removeSpectatorFromAllCaroTables(telegramId);
  io.to(`myplaylist:${telegramId}`).emit('caro:tableState', null);
  if (prevWatched) {
    emitCaroTableState(prevWatched);
    broadcastCaroLobby();
  }
}

async function handleCaroSendChat(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;
  const table = findCaroTableForMember(telegramId);
  if (!table) return;

  const rawText = String(payload.text ?? '').trim().replace(/\s+/g, ' ');
  const text = Array.from(rawText).slice(0, 120).join('');
  if (!text) return;

  const mark = getCaroPlayerMark(table, telegramId);
  const role = mark || 'spectator';
  const senderName = mark
    ? (table.players[mark]?.name || 'Người chơi')
    : (table.spectators?.get(telegramId)?.name || 'Khán giả');

  const msg = {
    id: crypto.randomBytes(4).toString('hex'),
    telegramId,
    senderName,
    role,
    text,
    createdAt: Date.now()
  };

  if (!Array.isArray(table.messages)) table.messages = [];
  table.messages.push(msg);
  if (table.messages.length > 50) {
    table.messages.shift();
  }

  emitCaroChatMessage(table, msg);
}

// ==================== COMMUNITY GAME: TIẾN LÊN MIỀN NAM (NHIỀU BÀN, TÙY CHỈNH CƯỢC, KHÁN GIẢ & CHAT) ====================
const TIENLEN_MAX_PLAYERS = 4;
const TIENLEN_MIN_PLAYERS = 2;
const TIENLEN_MAX_TABLES = 20;
const TIENLEN_MIN_BET = 10;
const TIENLEN_TURN_DURATION_MS = 30 * 1000;
const TIENLEN_AFK_TURN_DURATION_MS = 8 * 1000;

let tienLenMutationQueue = Promise.resolve();
function enqueueTienLenMutation(task) {
  const run = tienLenMutationQueue.then(task, task);
  tienLenMutationQueue = run.catch(() => {});
  return run;
}

const tienLenTables = new Map(); // tableId -> table

function clearTienLenTurnTimer(table) {
  if (!table) return;
  if (table.turnTimer) {
    clearTimeout(table.turnTimer);
    table.turnTimer = null;
  }
  table.turnEndsAt = null;
  table.turnToken += 1;
}

function scheduleTienLenTurnTimeout(table) {
  clearTienLenTurnTimer(table);
  const token = table.turnToken;
  const expectedTurnId = table.turnTelegramId;
  if (!expectedTurnId || table.phase !== 'playing') return;

  const currentPlayer = table.players.get(expectedTurnId);
  const durationMs = (Number(currentPlayer?.consecutiveTimeouts) || 0) >= 2
    ? TIENLEN_AFK_TURN_DURATION_MS
    : TIENLEN_TURN_DURATION_MS;

  table.turnEndsAt = Date.now() + durationMs;
  table.turnTimer = setTimeout(() => {
    table.turnTimer = null;
    enqueueTienLenMutation(async () => {
      const current = tienLenTables.get(table.id);
      if (!current || token !== current.turnToken || current.phase !== 'playing') return;
      if (current.turnTelegramId !== expectedTurnId) return;
      await handleTienLenAutoTurn(current, expectedTurnId);
    }).catch(err => {
      console.error('❌ Tiến Lên turn timeout error:', err);
    });
  }, durationMs);
}

function findTienLenTableByPlayer(telegramId) {
  const id = String(telegramId || '');
  if (!id) return null;
  for (const table of tienLenTables.values()) {
    if (table.players.has(id)) return table;
  }
  return null;
}

function findTienLenTableForMember(telegramId) {
  const id = String(telegramId || '');
  if (!id) return null;
  for (const table of tienLenTables.values()) {
    if (table.players.has(id) || table.spectators.has(id)) return table;
  }
  return null;
}

function removeSpectatorFromAllTienLenTables(telegramId) {
  const id = String(telegramId || '');
  let changed = null;
  for (const table of tienLenTables.values()) {
    if (table.spectators.delete(id)) {
      changed = table;
    }
  }
  return changed;
}

function emitToTienLenTableMembers(table, eventName, payload) {
  if (!table) return;
  for (const id of table.players.keys()) {
    io.to(`myplaylist:${id}`).emit(eventName, payload);
  }
  for (const id of table.spectators.keys()) {
    io.to(`myplaylist:${id}`).emit(eventName, payload);
  }
}

function buildTienLenLobbyPayload() {
  const list = Array.from(tienLenTables.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((table) => {
      const seatIds = table.seatOrder.filter(id => table.players.has(id));
      const host = table.players.get(table.hostTelegramId) || table.players.get(seatIds[0]);
      return {
        id: table.id,
        hostTelegramId: table.hostTelegramId,
        hostName: host?.name || 'Chủ bàn',
        betAmount: table.betAmount,
        phase: table.phase,
        roundNumber: table.roundNumber,
        playerCount: seatIds.length,
        maxPlayers: TIENLEN_MAX_PLAYERS,
        spectatorCount: table.spectators.size,
        players: seatIds.map(id => {
          const p = table.players.get(id);
          return { telegramId: p.telegramId, name: p.name };
        }),
        createdAt: table.createdAt
      };
    });
  return { tables: list, serverNow: Date.now() };
}

function broadcastTienLenLobby() {
  io.to(COMMUNITY_CHAT_ROOM).emit('tienlen:lobby', buildTienLenLobbyPayload());
}

function buildTienLenTablePayload(table) {
  if (!table) return null;
  const seatIds = table.seatOrder.filter(id => table.players.has(id));
  const players = seatIds.map((id, idx) => {
    const p = table.players.get(id);
    return {
      seat: idx + 1,
      telegramId: p.telegramId,
      name: p.name,
      avatarUrl: p.avatarUrl || null,
      petSpriteUrl: p.petSpriteUrl || null,
      petSpriteRows: p.petSpriteRows || 6,
      balance: Number(p.balance) || 0,
      handCount: Array.isArray(p.hand) ? p.hand.length : 0,
      passed: Boolean(p.passed),
      ready: p.telegramId === table.hostTelegramId ? true : p.ready !== false,
      finishRank: p.finishRank || null,
      isHost: p.telegramId === table.hostTelegramId,
    };
  });

  return {
    id: table.id,
    phase: table.phase,
    roundNumber: table.roundNumber,
    maxPlayers: TIENLEN_MAX_PLAYERS,
    minPlayers: TIENLEN_MIN_PLAYERS,
    betAmount: table.betAmount,
    hostTelegramId: table.hostTelegramId,
    players,
    spectators: Array.from(table.spectators.values()),
    messages: Array.isArray(table.messages) ? [...table.messages] : [],
    finishOrder: [...table.finishOrder],
    tableCards: [...table.tableCards],
    tableOwnerTelegramId: table.tableOwnerTelegramId,
    pendingChopPenalty: table.pendingChop ? table.pendingChop.totalPenalty : 0,
    turnTelegramId: table.turnTelegramId,
    turnEndsAt: table.turnEndsAt,
    lastActionText: table.lastActionText,
    lastResult: table.lastResult,
    serverNow: Date.now(),
  };
}

function emitTienLenPersonalSnapshot(socket) {
  const telegramId = String(socket?.telegramId || '');
  if (!telegramId) return;
  socket.emit('tienlen:lobby', buildTienLenLobbyPayload());
  const table = findTienLenTableForMember(telegramId);
  if (!table) {
    socket.emit('tienlen:tableState', null);
    socket.emit('tienlen:hand', { cards: [] });
    return;
  }
  socket.emit('tienlen:tableState', buildTienLenTablePayload(table));
  const p = table.players.get(telegramId);
  socket.emit('tienlen:hand', {
    cards: p && Array.isArray(p.hand) ? [...p.hand] : []
  });
}

function broadcastTienLenTableAndHands(table) {
  if (!table) return;
  const payload = buildTienLenTablePayload(table);
  emitToTienLenTableMembers(table, 'tienlen:tableState', payload);
  for (const [id, p] of table.players.entries()) {
    io.to(`myplaylist:${id}`).emit('tienlen:hand', {
      cards: Array.isArray(p.hand) ? [...p.hand] : []
    });
  }
  for (const id of table.spectators.keys()) {
    io.to(`myplaylist:${id}`).emit('tienlen:hand', { cards: [] });
  }
  broadcastTienLenLobby();
}

async function applyCoinPenaltyWithDebt(table, loserId, winnerId, amount) {
  const fee = Math.max(0, Math.floor(Number(amount) || 0));
  if (!loserId || !winnerId || loserId === winnerId || fee <= 0) {
    return { paid: 0, debtAdded: 0 };
  }

  const client = await pool.connect();
  let loserBalance = 0;
  let winnerBalance = 0;
  let actualPaid = 0;
  let debtAdded = 0;

  try {
    await client.query('BEGIN');
    const orderedIds = [loserId, winnerId].sort();
    for (const id of orderedIds) {
      await ensureGameWallet(id, client);
    }
    await client.query(`
      SELECT telegram_id
      FROM game_wallets
      WHERE telegram_id = ANY($1::text[])
      ORDER BY telegram_id ASC
      FOR UPDATE
    `, [orderedIds]);

    const loserRes = await client.query(`SELECT balance FROM game_wallets WHERE telegram_id = $1`, [loserId]);
    const currentBalance = Math.max(0, Number(loserRes.rows[0]?.balance) || 0);
    actualPaid = Math.min(currentBalance, fee);
    debtAdded = Math.max(0, fee - actualPaid);

    if (actualPaid > 0) {
      const deb = await client.query(`
        UPDATE game_wallets
        SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
        WHERE telegram_id = $1
        RETURNING balance
      `, [loserId, actualPaid]);
      loserBalance = Math.max(0, Number(deb.rows[0]?.balance) || 0);

      const cred = await client.query(`
        UPDATE game_wallets
        SET balance = balance + $2, total_won = total_won + $2, updated_at = CURRENT_TIMESTAMP
        WHERE telegram_id = $1
        RETURNING balance
      `, [winnerId, actualPaid]);
      winnerBalance = Math.max(0, Number(cred.rows[0]?.balance) || 0);
    } else {
      loserBalance = currentBalance;
      const winRes = await client.query(`SELECT balance FROM game_wallets WHERE telegram_id = $1`, [winnerId]);
      winnerBalance = Math.max(0, Number(winRes.rows[0]?.balance) || 0);
    }

    if (debtAdded > 0) {
      await client.query(`
        INSERT INTO game_coin_debts (lender_telegram_id, borrower_telegram_id, amount, updated_at)
        VALUES ($1, $2, $3)
        ON CONFLICT (lender_telegram_id, borrower_telegram_id)
        DO UPDATE SET
          amount = game_coin_debts.amount + EXCLUDED.amount,
          updated_at = CURRENT_TIMESTAMP
      `, [winnerId, loserId, debtAdded]);
    }

    await client.query('COMMIT');
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw err;
  } finally {
    client.release();
  }

  if (table) {
    const lp = table.players.get(loserId);
    if (lp) lp.balance = loserBalance;
    const wp = table.players.get(winnerId);
    if (wp) wp.balance = winnerBalance;
  }
  const bcL = bauCuaRoom.players.get(loserId);
  if (bcL) bcL.balance = loserBalance;
  const bcW = bauCuaRoom.players.get(winnerId);
  if (bcW) bcW.balance = winnerBalance;

  io.to(`myplaylist:${loserId}`).emit('baucua:wallet', { telegramId: loserId, balance: loserBalance });
  io.to(`myplaylist:${winnerId}`).emit('baucua:wallet', { telegramId: winnerId, balance: winnerBalance });

  if (debtAdded > 0) {
    await emitDebtsSnapshotToUser(loserId);
    await emitDebtsSnapshotToUser(winnerId);
  }

  return { paid: actualPaid, debtAdded };
}

async function settlePendingTienLenChop(table) {
  const chop = table.pendingChop;
  const winnerId = table.tableOwnerTelegramId;
  table.pendingChop = null;
  if (!chop || !winnerId || chop.victimTelegramId === winnerId || chop.totalPenalty <= 0) return null;

  const { paid, debtAdded } = await applyCoinPenaltyWithDebt(
    table,
    chop.victimTelegramId,
    winnerId,
    chop.totalPenalty
  );
  const victimName = table.players.get(chop.victimTelegramId)?.name || 'Người chơi';
  const winnerName = table.players.get(winnerId)?.name || 'Người chơi';
  const debtNote = debtAdded > 0 ? ` (ghi Sổ Nợ ${formatCoinVi(debtAdded)} Xu)` : '';
  const summary = `⚡ ${winnerName} chặt ${victimName}: +${formatCoinVi(chop.totalPenalty)} Xu${debtNote}!`;
  emitToTienLenTableMembers(table, 'tienlen:toast', { type: 'info', message: summary });
  return { victimName, winnerName, amount: chop.totalPenalty, paid, debtAdded, summary };
}

async function evictInsufficientTienLenPlayers(table) {
  const ids = Array.from(table.players.keys());
  if (ids.length === 0) return;
  const profiles = await fetchTelegramUserProfiles(ids);
  for (const id of ids) {
    const p = table.players.get(id);
    if (!p) continue;
    const bal = profiles.has(id) ? Number(profiles.get(id).balance || 0) : Number(p.balance || 0);
    p.balance = bal;
    if (bal <= 0 && table.betAmount > 0) {
      table.players.delete(id);
      table.seatOrder = table.seatOrder.filter(x => x !== id);
      table.spectators.set(id, { telegramId: id, name: p.name, avatarUrl: p.avatarUrl || null });
      io.to(`myplaylist:${id}`).emit('tienlen:hand', { cards: [] });
      io.to(`myplaylist:${id}`).emit('tienlen:toast', {
        type: 'info',
        message: '💸 Bạn còn 0 Xu nên được chuyển sang chế độ khán giả. Có Xu lại hãy bấm Ngồi vào bàn!'
      });
    }
  }
  if (table.hostTelegramId && !table.players.has(table.hostTelegramId)) {
    table.hostTelegramId = table.seatOrder[0] || null;
  }
}

async function finishTienLenRound(table, { winType = 'normal', instantWinnerId = null, instantLabel = '' } = {}) {
  clearTienLenTurnTimer(table);
  const chopLog = await settlePendingTienLenChop(table);

  const seatIds = table.seatOrder.filter(id => table.players.has(id));
  const penaltyNotes = [];
  if (chopLog?.summary) penaltyNotes.push(chopLog.summary);

  const bet = Math.max(0, Number(table.betAmount) || 0);
  const payouts = new Map();

  if (winType === 'instant' && instantWinnerId) {
    for (const id of seatIds) payouts.set(id, bet);
    table.finishOrder = [instantWinnerId, ...seatIds.filter(id => id !== instantWinnerId)];
  } else {
    for (const id of seatIds) {
      if (!table.finishOrder.includes(id)) table.finishOrder.push(id);
    }
    const order = table.finishOrder;
    const n = order.length;
    if (n >= 2) {
      payouts.set(order[0], bet * 2);
      payouts.set(order[n - 1], 0);
      if (n === 3) {
        payouts.set(order[1], bet);
      } else if (n >= 4) {
        const thirdShare = Math.floor(bet * 0.5);
        payouts.set(order[2], thirdShare);
        payouts.set(order[1], bet * 2 - thirdShare);
      }
    }
  }

  for (const [id, retAmount] of payouts.entries()) {
    const p = table.players.get(id);
    if (!p) continue;
    p.betEscrow = 0;
    const isWinner = id === table.finishOrder[0];
    if (retAmount > 0 || isWinner) {
      await ensureGameWallet(id);
      const res = await pool.query(`
        UPDATE game_wallets
        SET
          balance = balance + $2,
          matches_won = matches_won + $3,
          updated_at = CURRENT_TIMESTAMP
        WHERE telegram_id = $1
        RETURNING balance, matches_won AS "matchesWon"
      `, [id, retAmount, isWinner ? 1 : 0]);
      p.balance = Math.max(0, Number(res.rows[0]?.balance) || p.balance);
      io.to(`myplaylist:${id}`).emit('baucua:wallet', {
        telegramId: id,
        balance: p.balance,
        matchesWon: Number(res.rows[0]?.matchesWon) || 0
      });
    }
  }

  const firstWinnerId = table.finishOrder[0];
  const firstWinnerName = table.players.get(firstWinnerId)?.name || 'Người thắng';

  if (bet > 0) {
    if (winType === 'instant' && instantWinnerId) {
      for (const id of seatIds) {
        if (id === instantWinnerId) continue;
        const p = table.players.get(id);
        const { debtAdded } = await applyCoinPenaltyWithDebt(table, id, instantWinnerId, bet);
        const debtText = debtAdded > 0 ? ` (Sổ nợ +${formatCoinVi(debtAdded)})` : '';
        penaltyNotes.push(`🌟 ${p?.name || 'Người chơi'} thua Tới trắng (-${formatCoinVi(bet)} Xu${debtText})`);
      }
    } else {
      for (const id of seatIds) {
        if (id === firstWinnerId) continue;
        const p = table.players.get(id);
        if (!p || !Array.isArray(p.hand) || p.hand.length === 0) continue;
        const deadwood = TienLenRules.calculateDeadwoodPenalty(p.hand, bet);
        if (deadwood.total > 0) {
          const { debtAdded } = await applyCoinPenaltyWithDebt(table, id, firstWinnerId, deadwood.total);
          const debtText = debtAdded > 0 ? ` · Sổ nợ +${formatCoinVi(debtAdded)}` : '';
          penaltyNotes.push(`🐷 ${p.name}: ${deadwood.details.join(', ')} → ${firstWinnerName} (+${formatCoinVi(deadwood.total)} Xu${debtText})`);
        }
      }
    }
  }

  const rankings = table.finishOrder.map((id, idx) => {
    const p = table.players.get(id);
    const escrowNet =
      winType === 'instant' && instantWinnerId
        ? (id === instantWinnerId ? bet * Math.max(0, seatIds.length - 1) : -bet)
        : (payouts.get(id) ?? 0) - bet;
    return {
      rank: idx + 1,
      telegramId: id,
      name: p?.name || 'Người chơi',
      netEscrow: escrowNet,
      remainingCards: p?.hand?.length || 0,
    };
  });

  const instantCards =
    winType === 'instant' && instantWinnerId && Array.isArray(table.players.get(instantWinnerId)?.hand)
      ? [...table.players.get(instantWinnerId).hand]
      : [];

  table.phase = 'finished';
  table.turnTelegramId = null;
  table.lastResult = {
    roundNumber: table.roundNumber,
    winType,
    instantLabel,
    instantCards,
    rankings,
    penaltyNotes,
    settledAt: Date.now(),
  };
  table.lastActionText = winType === 'instant'
    ? `🌟 ${firstWinnerName} TỚI TRẮNG (${instantLabel})!`
    : `🏆 Ván #${table.roundNumber} kết thúc! ${firstWinnerName} về Nhất.`;

  await evictInsufficientTienLenPlayers(table);
  if (table.players.size === 0 && table.spectators.size === 0) {
    tienLenTables.delete(table.id);
    broadcastTienLenLobby();
    return;
  }
  broadcastTienLenTableAndHands(table);
}

function getNextActiveTienLenTurnId(table, fromId, { ignorePassed = false } = {}) {
  const order = table.seatOrder.filter(id => {
    const p = table.players.get(id);
    return p && Array.isArray(p.hand) && p.hand.length > 0;
  });
  if (order.length === 0) return null;
  const startIdx = Math.max(0, order.indexOf(fromId));
  for (let step = 1; step <= order.length; step++) {
    const candId = order[(startIdx + step) % order.length];
    const p = table.players.get(candId);
    if (!p) continue;
    if (ignorePassed || !p.passed) return candId;
  }
  return null;
}

async function advanceTienLenTurnOrNewCircle(table, actingId) {
  const activeWithCards = table.seatOrder.filter(id => {
    const p = table.players.get(id);
    return p && Array.isArray(p.hand) && p.hand.length > 0;
  });

  if (activeWithCards.length <= 1) {
    await finishTienLenRound(table, { winType: 'normal' });
    return;
  }

  const nextId = getNextActiveTienLenTurnId(table, actingId, { ignorePassed: false });
  if (!nextId || nextId === table.tableOwnerTelegramId) {
    await settlePendingTienLenChop(table);
    for (const p of table.players.values()) p.passed = false;
    const owner = table.players.get(table.tableOwnerTelegramId);
    const openerId = owner && owner.hand.length > 0
      ? owner.telegramId
      : getNextActiveTienLenTurnId(table, table.tableOwnerTelegramId, { ignorePassed: true });

    table.tableCards = [];
    table.tableOwnerTelegramId = null;
    table.turnTelegramId = openerId;
    const openerName = table.players.get(openerId)?.name || 'Người chơi';
    table.lastActionText = `🔄 Vòng mới! Đến lượt ${openerName} đánh tự do.`;
    scheduleTienLenTurnTimeout(table);
    broadcastTienLenTableAndHands(table);
    return;
  }

  table.turnTelegramId = nextId;
  scheduleTienLenTurnTimeout(table);
  broadcastTienLenTableAndHands(table);
}

async function handleTienLenAutoTurn(table, playerId) {
  if (table.phase !== 'playing' || table.turnTelegramId !== playerId) return;
  const player = table.players.get(playerId);
  if (!player || player.hand.length === 0) return;

  player.consecutiveTimeouts = (Number(player.consecutiveTimeouts) || 0) + 1;

  if (table.tableCards.length === 0) {
    const lowest = TienLenRules.pickLowestSingle(player.hand);
    if (lowest.length > 0) {
      await executeTienLenPlay(table, player, lowest, { isAuto: true });
      return;
    }
  }

  player.passed = true;
  table.lastActionText = `⏱ ${player.name} hết giờ nên tự động Bỏ lượt.`;
  await advanceTienLenTurnOrNewCircle(table, playerId);
}

async function executeTienLenPlay(table, player, rawCardIds, { isAuto = false } = {}) {
  const handSet = new Set(player.hand);
  const cleanIds = [];
  for (const id of rawCardIds) {
    const parsed = TienLenRules.parseCard(id);
    if (!parsed || !handSet.has(parsed.id) || cleanIds.includes(parsed.id)) {
      return { ok: false, message: 'Lá bài không hợp lệ hoặc không có trên tay bạn.' };
    }
    cleanIds.push(parsed.id);
  }

  const check = TienLenRules.canBeat(cleanIds, table.tableCards);
  if (!check.ok) {
    return { ok: false, message: check.reason };
  }

  if (check.isChop && table.tableOwnerTelegramId && table.tableOwnerTelegramId !== player.telegramId && table.betAmount > 0) {
    const prevTopCombo = TienLenRules.classifyCombo(table.tableCards);
    const chopFee = TienLenRules.getChopPenaltyValue(prevTopCombo, table.betAmount);
    const prevTotal = table.pendingChop ? table.pendingChop.totalPenalty : 0;
    table.pendingChop = {
      victimTelegramId: table.tableOwnerTelegramId,
      totalPenalty: prevTotal + chopFee,
    };
  } else if (table.tableCards.length === 0) {
    table.pendingChop = null;
  }

  const playedSet = new Set(check.combo.cards);
  player.hand = player.hand.filter(id => !playedSet.has(id));
  player.passed = false;
  table.tableCards = check.combo.cards;
  table.tableOwnerTelegramId = player.telegramId;

  const prefix = isAuto ? '⏱ Tự đánh: ' : '';
  table.lastActionText = `${prefix}${player.name} đánh ${check.combo.cards.join(' ')}`;

  if (player.hand.length === 0 && !table.finishOrder.includes(player.telegramId)) {
    table.finishOrder.push(player.telegramId);
    player.finishRank = table.finishOrder.length;
    table.lastActionText = `🎉 ${player.name} đã hết bài (Hạng #${player.finishRank})!`;
    if (table.pendingChop) {
      await settlePendingTienLenChop(table);
    }
  }

  await advanceTienLenTurnOrNewCircle(table, player.telegramId);
  return { ok: true };
}

async function handleTienLenCreateTable(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;
  if (!bauCuaGameEnabled) {
    socket.emit('baucua:error', { message: '🔒 Game hiện đang tạm khóa bởi Owner.' });
    return;
  }
  if (findTienLenTableByPlayer(telegramId)) {
    socket.emit('baucua:error', { message: 'Bạn đang ở trong một bàn Tiến Lên khác rồi.' });
    return;
  }
  if (tienLenTables.size >= TIENLEN_MAX_TABLES) {
    socket.emit('baucua:error', { message: `Hiện đã đạt tối đa ${TIENLEN_MAX_TABLES} bàn Tiến Lên.` });
    return;
  }

  const wallet = await ensureGameWallet(telegramId);
  const betAmount = Math.floor(Number(payload.betAmount ?? 0));
  if (!Number.isFinite(betAmount) || (betAmount !== 0 && betAmount < TIENLEN_MIN_BET)) {
    socket.emit('baucua:error', { message: `Mức cược phải là 0 Xu (chơi vui) hoặc từ ${TIENLEN_MIN_BET} Xu trở lên.` });
    return;
  }
  if (betAmount > wallet.balance) {
    socket.emit('baucua:error', {
      message: `Mức cược không được vượt quá số dư ví hiện tại của bạn (${formatCoinVi(wallet.balance)} Xu).`
    });
    return;
  }

  const prevWatched = removeSpectatorFromAllTienLenTables(telegramId);
  if (prevWatched) {
    emitToTienLenTableMembers(prevWatched, 'tienlen:tableState', buildTienLenTablePayload(prevWatched));
  }

  const profiles = await fetchTelegramUserProfiles([telegramId]);
  const profile = profiles.get(telegramId);
  const tableId = crypto.randomBytes(4).toString('hex');

  const table = {
    id: tableId,
    phase: 'lobby',
    roundNumber: 0,
    betAmount,
    hostTelegramId: telegramId,
    players: new Map(),
    seatOrder: [telegramId],
    spectators: new Map(),
    messages: [],
    finishOrder: [],
    tableCards: [],
    tableOwnerTelegramId: null,
    pendingChop: null,
    turnTelegramId: null,
    turnEndsAt: null,
    turnTimer: null,
    turnToken: 0,
    lastActionText: `${profile?.name || 'Chủ bàn'} đã tạo bàn Tiến Lên (${betAmount > 0 ? formatCoinVi(betAmount) + ' Xu' : '0 Xu chơi vui'}).`,
    lastResult: null,
    createdAt: Date.now(),
  };

  table.players.set(telegramId, {
    telegramId,
    name: profile?.name || 'Chủ bàn',
    avatarUrl: profile?.avatarUrl || null,
    petSpriteUrl: profile?.petSpriteUrl || null,
    petSpriteRows: profile?.petSpriteRows || 6,
    joinedAt: Date.now(),
    balance: wallet.balance,
    hand: [],
    passed: false,
    ready: true,
    consecutiveTimeouts: 0,
    finishRank: null,
    betEscrow: 0,
  });

  tienLenTables.set(tableId, table);
  broadcastTienLenTableAndHands(table);
}

async function handleTienLenJoinTable(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;
  if (!bauCuaGameEnabled) {
    socket.emit('baucua:error', { message: '🔒 Game hiện đang tạm khóa bởi Owner.' });
    return;
  }

  const existing = findTienLenTableByPlayer(telegramId);
  if (existing) {
    emitTienLenPersonalSnapshot(socket);
    return;
  }

  const tableId = String(payload.tableId || '').trim();
  const table = tienLenTables.get(tableId);
  if (!table) {
    socket.emit('baucua:error', { message: 'Bàn Tiến Lên này không còn tồn tại.' });
    return;
  }
  if (table.phase === 'playing') {
    socket.emit('baucua:error', { message: 'Ván bài đang diễn ra, bạn có thể bấm Xem để cổ vũ!' });
    return;
  }
  if (table.players.size >= TIENLEN_MAX_PLAYERS) {
    socket.emit('baucua:error', { message: `Bàn đã đủ ${TIENLEN_MAX_PLAYERS} người!` });
    return;
  }

  const wallet = await ensureGameWallet(telegramId);
  if (wallet.balance < table.betAmount) {
    socket.emit('baucua:error', {
      message: `Cần tối thiểu ${formatCoinVi(table.betAmount)} Xu để ngồi bàn này (bạn có ${formatCoinVi(wallet.balance)} Xu).`
    });
    return;
  }

  const prevWatched = removeSpectatorFromAllTienLenTables(telegramId);
  if (prevWatched && prevWatched.id !== table.id) {
    emitToTienLenTableMembers(prevWatched, 'tienlen:tableState', buildTienLenTablePayload(prevWatched));
  }

  const profiles = await fetchTelegramUserProfiles([telegramId]);
  const profile = profiles.get(telegramId);
  table.players.set(telegramId, {
    telegramId,
    name: profile?.name || 'Người chơi',
    avatarUrl: profile?.avatarUrl || null,
    petSpriteUrl: profile?.petSpriteUrl || null,
    petSpriteRows: profile?.petSpriteRows || 6,
    joinedAt: Date.now(),
    balance: wallet.balance,
    hand: [],
    passed: false,
    ready: true,
    consecutiveTimeouts: 0,
    finishRank: null,
    betEscrow: 0,
  });
  table.seatOrder.push(telegramId);
  if (!table.hostTelegramId || !table.players.has(table.hostTelegramId)) {
    table.hostTelegramId = telegramId;
  }
  table.lastActionText = `✋ ${profile?.name || 'Người chơi'} đã ngồi vào bàn (${table.players.size}/${TIENLEN_MAX_PLAYERS}).`;
  broadcastTienLenTableAndHands(table);
}

async function handleTienLenLeaveTable(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;
  const table = findTienLenTableByPlayer(telegramId);
  if (!table) return;
  const player = table.players.get(telegramId);
  if (!player) return;

  if (table.phase === 'playing' && player.hand.length > 0) {
    socket.emit('baucua:error', { message: 'Ván đang đánh, không thể rời bàn giữa chừng!' });
    return;
  }

  table.players.delete(telegramId);
  table.seatOrder = table.seatOrder.filter(id => id !== telegramId);
  if (table.hostTelegramId === telegramId) {
    table.hostTelegramId = table.seatOrder[0] || null;
  }
  socket.emit('tienlen:tableState', null);
  socket.emit('tienlen:hand', { cards: [] });

  if (table.players.size === 0) {
    clearTienLenTurnTimer(table);
    for (const specId of table.spectators.keys()) {
      io.to(`myplaylist:${specId}`).emit('tienlen:tableState', null);
    }
    tienLenTables.delete(table.id);
    broadcastTienLenLobby();
    return;
  }

  table.lastActionText = `🚪 ${player.name} đã rời bàn.`;
  broadcastTienLenTableAndHands(table);
}

async function handleTienLenUpdateBet(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  const table = findTienLenTableByPlayer(telegramId);
  if (!table || table.hostTelegramId !== telegramId) {
    socket.emit('baucua:error', { message: 'Chỉ Chủ bàn mới được đổi mức cược!' });
    return;
  }
  if (table.phase === 'playing') {
    socket.emit('baucua:error', { message: 'Không thể đổi cược khi ván đang diễn ra!' });
    return;
  }
  const betAmount = Math.floor(Number(payload.betAmount ?? 0));
  if (!Number.isFinite(betAmount) || (betAmount !== 0 && betAmount < TIENLEN_MIN_BET)) {
    socket.emit('baucua:error', { message: `Mức cược phải là 0 Xu hoặc từ ${TIENLEN_MIN_BET} Xu trở lên.` });
    return;
  }
  const wallet = await ensureGameWallet(telegramId);
  if (betAmount > wallet.balance) {
    socket.emit('baucua:error', { message: 'Mức cược vượt quá số dư ví hiện tại của bạn.' });
    return;
  }
  table.betAmount = betAmount;
  for (const p of table.players.values()) {
    p.ready = p.telegramId === table.hostTelegramId;
  }
  table.lastActionText = `💰 Chủ bàn đã đổi mức cược thành ${betAmount > 0 ? formatCoinVi(betAmount) + ' Xu' : '0 Xu (chơi vui)'}. Khách bấm Sẵn sàng để xác nhận!`;
  broadcastTienLenTableAndHands(table);
}

async function handleTienLenToggleReady(socket) {
  const telegramId = String(socket.telegramId || '');
  const table = findTienLenTableByPlayer(telegramId);
  if (!table || table.phase === 'playing') return;
  if (table.hostTelegramId === telegramId) return;
  const p = table.players.get(telegramId);
  if (!p) return;

  const nextReady = !p.ready;
  if (nextReady && table.betAmount > 0) {
    const wallet = await ensureGameWallet(telegramId);
    p.balance = wallet.balance;
    if (wallet.balance < table.betAmount) {
      socket.emit('baucua:error', {
        message: `Ví bạn chỉ còn ${formatCoinVi(wallet.balance)} Xu, không đủ mức cược ${formatCoinVi(table.betAmount)} Xu.`
      });
      return;
    }
  }
  p.ready = nextReady;
  broadcastTienLenTableAndHands(table);
}

async function handleTienLenWatchTable(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;
  if (!bauCuaGameEnabled) {
    socket.emit('baucua:error', { message: '🔒 Game hiện đang tạm khóa bởi Owner.' });
    return;
  }
  if (findTienLenTableByPlayer(telegramId)) {
    socket.emit('baucua:error', { message: 'Bạn đang ngồi chơi trong một bàn khác rồi.' });
    return;
  }
  const table = tienLenTables.get(String(payload.tableId || '').trim());
  if (!table) {
    socket.emit('baucua:error', { message: 'Bàn Tiến Lên này không còn tồn tại.' });
    return;
  }
  const prev = removeSpectatorFromAllTienLenTables(telegramId);
  if (prev && prev.id !== table.id) {
    emitToTienLenTableMembers(prev, 'tienlen:tableState', buildTienLenTablePayload(prev));
  }
  const profiles = await fetchTelegramUserProfiles([telegramId]);
  const profile = profiles.get(telegramId);
  table.spectators.set(telegramId, {
    telegramId,
    name: profile?.name || 'Khán giả',
    avatarUrl: profile?.avatarUrl || null
  });
  socket.emit('tienlen:hand', { cards: [] });
  emitToTienLenTableMembers(table, 'tienlen:tableState', buildTienLenTablePayload(table));
  broadcastTienLenLobby();
}

async function handleTienLenLeaveWatch(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;
  const prev = removeSpectatorFromAllTienLenTables(telegramId);
  socket.emit('tienlen:tableState', null);
  socket.emit('tienlen:hand', { cards: [] });
  if (prev) {
    emitToTienLenTableMembers(prev, 'tienlen:tableState', buildTienLenTablePayload(prev));
    broadcastTienLenLobby();
  }
}

async function handleTienLenSendChat(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;
  const table = findTienLenTableForMember(telegramId);
  if (!table) return;

  const rawText = String(payload.text ?? '').trim().replace(/\s+/g, ' ');
  const text = Array.from(rawText).slice(0, 120).join('');
  if (!text) return;

  const p = table.players.get(telegramId);
  const role = p ? 'player' : 'spectator';
  const senderName = p?.name || table.spectators.get(telegramId)?.name || 'Khán giả';

  const msg = {
    id: crypto.randomBytes(4).toString('hex'),
    telegramId,
    senderName,
    role,
    text,
    createdAt: Date.now()
  };

  if (!Array.isArray(table.messages)) table.messages = [];
  table.messages.push(msg);
  if (table.messages.length > 50) table.messages.shift();

  emitToTienLenTableMembers(table, 'tienlen:chatMessage', msg);
}

async function handleTienLenStartMatch(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;
  const table = findTienLenTableByPlayer(telegramId);
  if (!table) return;

  if (!bauCuaGameEnabled) {
    socket.emit('baucua:error', { message: '🔒 Game hiện đang tạm khóa bởi Owner.' });
    return;
  }
  if (table.phase === 'playing') {
    socket.emit('baucua:error', { message: 'Ván bài đang diễn ra rồi!' });
    return;
  }
  if (table.hostTelegramId !== telegramId && socket.isAdmin !== true && socket.adminRole !== 'owner') {
    socket.emit('baucua:error', { message: 'Chỉ Chủ bàn hoặc Admin/Owner mới có quyền Chia bài!' });
    return;
  }

  await evictInsufficientTienLenPlayers(table);
  const seatIds = table.seatOrder.filter(id => table.players.has(id));
  if (seatIds.length < TIENLEN_MIN_PLAYERS) {
    socket.emit('baucua:error', { message: `Cần ít nhất ${TIENLEN_MIN_PLAYERS} người ngồi bàn để bắt đầu!` });
    return;
  }

  const unreadyGuests = seatIds
    .map(id => table.players.get(id))
    .filter(p => p && p.telegramId !== table.hostTelegramId && p.ready === false);
  if (unreadyGuests.length > 0) {
    socket.emit('baucua:error', {
      message: `Đang chờ bấm Sẵn sàng: ${unreadyGuests.map(p => p.name).join(', ')}`
    });
    return;
  }

  const bet = Math.max(0, Number(table.betAmount) || 0);
  if (bet > 0) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const sortedIds = [...seatIds].sort();
      for (const id of sortedIds) await ensureGameWallet(id, client);
      const checkRes = await client.query(`
        SELECT telegram_id AS "telegramId", balance
        FROM game_wallets
        WHERE telegram_id = ANY($1::text[])
        ORDER BY telegram_id ASC
        FOR UPDATE
      `, [sortedIds]);

      const lacking = [];
      for (const row of checkRes.rows) {
        const bal = Math.max(0, Number(row.balance) || 0);
        if (bal < bet) {
          const name = table.players.get(String(row.telegramId))?.name || 'Người chơi';
          lacking.push(`${name} (${formatCoinVi(bal)} Xu)`);
        }
      }
      if (lacking.length > 0) {
        await client.query('ROLLBACK');
        socket.emit('baucua:error', { message: `Chưa đủ ${formatCoinVi(bet)} Xu: ${lacking.join(', ')}` });
        return;
      }

      for (const id of sortedIds) {
        const deb = await client.query(`
          UPDATE game_wallets
          SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
          WHERE telegram_id = $1
          RETURNING balance
        `, [id, bet]);
        const p = table.players.get(id);
        if (p) {
          p.balance = Math.max(0, Number(deb.rows[0]?.balance) || 0);
          p.betEscrow = bet;
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw err;
    } finally {
      client.release();
    }

    for (const id of seatIds) {
      const p = table.players.get(id);
      if (p) io.to(`myplaylist:${id}`).emit('baucua:wallet', { telegramId: id, balance: p.balance });
    }
  }

  const deck = TienLenRules.createDeck();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }

  table.roundNumber += 1;
  table.phase = 'playing';
  table.finishOrder = [];
  table.tableCards = [];
  table.tableOwnerTelegramId = null;
  table.pendingChop = null;
  table.lastResult = null;

  for (let i = 0; i < seatIds.length; i++) {
    const p = table.players.get(seatIds[i]);
    if (!p) continue;
    p.hand = TienLenRules.sortCards(deck.slice(i * 13, (i + 1) * 13));
    p.passed = false;
    p.consecutiveTimeouts = 0;
    p.finishRank = null;
  }

  for (const id of seatIds) {
    const p = table.players.get(id);
    const instant = p ? TienLenRules.detectInstantWin(p.hand) : null;
    if (instant) {
      await finishTienLenRound(table, {
        winType: 'instant',
        instantWinnerId: id,
        instantLabel: instant.label,
      });
      return;
    }
  }

  let starterId = seatIds[0];
  let bestScore = Infinity;
  for (const id of seatIds) {
    const p = table.players.get(id);
    const firstCard = p?.hand?.[0] ? TienLenRules.parseCard(p.hand[0]) : null;
    if (firstCard && firstCard.score < bestScore) {
      bestScore = firstCard.score;
      starterId = id;
    }
  }

  table.turnTelegramId = starterId;
  const starterName = table.players.get(starterId)?.name || 'Người chơi';
  table.lastActionText = `🃏 Ván #${table.roundNumber} bắt đầu! ${starterName} đánh trước.`;
  scheduleTienLenTurnTimeout(table);
  broadcastTienLenTableAndHands(table);
}

async function handleTienLenPlayCards(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  const table = findTienLenTableByPlayer(telegramId);
  if (!table || table.phase !== 'playing' || table.turnTelegramId !== telegramId) {
    socket.emit('baucua:error', { message: 'Chưa tới lượt đánh của bạn!' });
    return;
  }
  const player = table.players.get(telegramId);
  if (!player) return;

  const cards = Array.isArray(payload.cards) ? payload.cards : [];
  player.consecutiveTimeouts = 0;
  const res = await executeTienLenPlay(table, player, cards, { isAuto: false });
  if (!res.ok) socket.emit('baucua:error', { message: res.message });
}

async function handleTienLenPass(socket) {
  const telegramId = String(socket.telegramId || '');
  const table = findTienLenTableByPlayer(telegramId);
  if (!table || table.phase !== 'playing' || table.turnTelegramId !== telegramId) {
    socket.emit('baucua:error', { message: 'Chưa tới lượt của bạn!' });
    return;
  }
  if (table.tableCards.length === 0) {
    socket.emit('baucua:error', { message: 'Bạn đang mở vòng mới, phải đánh ít nhất 1 lá!' });
    return;
  }
  const player = table.players.get(telegramId);
  if (!player) return;

  player.passed = true;
  player.consecutiveTimeouts = 0;
  table.lastActionText = `⏭ ${player.name} Bỏ lượt.`;
  await advanceTienLenTurnOrNewCircle(table, telegramId);
}

async function refundAndResetTienLenRoom() {
  for (const table of tienLenTables.values()) {
    clearTienLenTurnTimer(table);
    if (table.phase === 'playing') {
      for (const p of table.players.values()) {
        if (p.betEscrow > 0) {
          const res = await pool.query(`
            UPDATE game_wallets
            SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP
            WHERE telegram_id = $1
            RETURNING balance, matches_won AS "matchesWon"
          `, [p.telegramId, p.betEscrow]);
          const newBal = Math.max(0, Number(res.rows[0]?.balance) || p.balance);
          io.to(`myplaylist:${p.telegramId}`).emit('baucua:wallet', {
            telegramId: p.telegramId,
            balance: newBal,
            matchesWon: Number(res.rows[0]?.matchesWon) || 0
          });
        }
        io.to(`myplaylist:${p.telegramId}`).emit('tienlen:hand', { cards: [] });
        io.to(`myplaylist:${p.telegramId}`).emit('tienlen:tableState', null);
      }
    } else {
      for (const p of table.players.keys()) {
        io.to(`myplaylist:${p}`).emit('tienlen:tableState', null);
      }
    }
    for (const sId of table.spectators.keys()) {
      io.to(`myplaylist:${sId}`).emit('tienlen:tableState', null);
    }
  }
  tienLenTables.clear();
  broadcastTienLenLobby();
}

// ==================== PET SHOP PHASE 2 ====================
// Danh mục Pet — khi bạn vẽ thêm Pet mới, chỉ cần thêm ảnh vào public/img/pets/
// và thêm 1 object vào mảng PET_CATALOG bên dưới.
const PET_CATALOG = [
  {
    id: 'lucky_cat',
    name: 'Mèo Thần Tài',
    species: 'cat',
    description: 'Chú mèo chibi mang lại may mắn trong mọi ván Bầu Cua, Cờ Caro và Tiến Lên.',
    price: 4000,
    rarity: 'rare', // common | rare | epic | legendary
    spriteUrl: '/img/pets/lucky-cat.webp',
    spriteRows: 6,
  },
  {
    id: 'axolotl',
    name: 'Kỳ Nhông Hồng',
    species: 'axolotl',
    description: 'Bé kỳ nhông nước hồng phấn siêu đáng yêu, luôn cười tươi cổ vũ bạn mỗi ván đấu.',
    price: 5000,
    rarity: 'rare',
    spriteUrl: '/img/pets/axolotl.webp',
    spriteRows: 6,
  },
  {
    id: 'banana_cat',
    name: 'Mèo Chuối',
    species: 'cat',
    description: 'Mèo mướp mặc áo chuối vàng tinh nghịch, chuyên mang năng lượng vui vẻ tới bàn chơi.',
    price: 6000,
    rarity: 'epic',
    spriteUrl: '/img/pets/banana-cat.webp',
    spriteRows: 6,
  },
  {
    id: 'wukong_monkey',
    name: 'Ngộ Không Mini',
    species: 'monkey',
    description: 'Đại Thánh nhí đội kim cô lấp lánh, biểu cảm cực lầy và khí chất bất bại.',
    price: 8000,
    rarity: 'legendary',
    spriteUrl: '/img/pets/wukong-monkey.webp',
    spriteRows: 8,
  },
  {
    id: 'corgi',
    name: 'Corgi Chibi',
    species: 'dog',
    description: 'Chú cún Corgi đeo khăn cổ xanh siêu lanh lợi, chạy cực sung và luôn vẫy đuôi cổ vũ bạn.',
    price: 5500,
    rarity: 'epic',
    spriteUrl: '/img/pets/corgi.webp',
    spriteRows: 6,
  },
  {
    id: 'cho_rach',
    name: 'Chó Rách',
    species: 'dog',
    description: 'Chú chó đường phố lanh lợi, máu chiến và cực kỳ trung thành cùng bạn chinh chiến mọi bàn cờ.',
    price: 4500,
    rarity: 'rare',
    spriteUrl: '/img/pets/cho-rach.webp',
    spriteRows: 8,
  },
  {
    id: 'husky_dubai',
    name: 'Husky Dubai',
    species: 'dog',
    description: 'Đại gia Husky phong cách Dubai siêu ngầu, vừa sang chảnh vừa tung đòn cực gắt.',
    price: 6000,
    rarity: 'epic',
    spriteUrl: '/img/pets/husky-dubai.webp',
    spriteRows: 8,
  },
  {
    id: 'crocodile',
    name: 'Cá Sấu Đầm Lầy',
    species: 'crocodile',
    habitat: 'swamp',
    description: 'Chiến binh đầm lầy siêu ngầu, thích bơi lội dưới nước sâu và nhô đầu rình mồi.',
    price: 6500,
    rarity: 'epic',
    spriteUrl: '/img/pets/crocodile.webp',
    spriteRows: 6,
  },
  {
    id: 'blue_bird',
    name: 'Chim Xanh',
    species: 'bird',
    habitat: 'sky',
    description: 'Chú chim xanh bay lượn trên bầu trời Ghibli, tăng +20% Xu thưởng khi chơi Flappy Bird.',
    price: 7000,
    rarity: 'epic',
    spriteUrl: '/img/pets/Blue-bird.webp',
    spriteRows: 6,
  }
];
const PET_CATALOG_MAP = new Map(PET_CATALOG.map(p => [p.id, p]));

const PET_FOOD_CATALOG = [
  {
    id: 'food_cat',
    name: 'Pate Cá Hồi',
    species: 'cat',
    speciesLabel: 'Dành riêng cho Mèo',
    emoji: '🐟',
    price: 150,
    combo5Price: 600,
    expGain: 20,
    description: 'Thơm lừng vị cá hồi tươi. Chỉ dành cho các bé Mèo (Mèo Thần Tài, Mèo Chuối).',
  },
  {
    id: 'food_dog',
    name: 'Xương Thịt Corgi',
    species: 'dog',
    speciesLabel: 'Dành riêng cho Chó',
    emoji: '🦴',
    price: 150,
    combo5Price: 600,
    expGain: 20,
    description: 'Xương thịt nướng giòn rụm giàu dinh dưỡng. Chỉ dành cho các bé Chó (Corgi Chibi, Chó Rách, Husky Dubai).',
  },
  {
    id: 'food_monkey',
    name: 'Đào Tiên & Chuối Vàng',
    species: 'monkey',
    speciesLabel: 'Dành riêng cho Khỉ',
    emoji: '🍌',
    price: 150,
    combo5Price: 600,
    expGain: 20,
    description: 'Món khoái khẩu của Đại Thánh nhí. Chỉ dành cho các bé Khỉ (Ngộ Không Mini).',
  },
  {
    id: 'food_axolotl',
    name: 'Tép Khô Thủy Sinh',
    species: 'axolotl',
    speciesLabel: 'Dành riêng cho Kỳ Nhông',
    emoji: '🦐',
    price: 150,
    combo5Price: 600,
    expGain: 20,
    description: 'Tép khô giàu đạm cho sinh vật nước. Chỉ dành cho Kỳ Nhông Hồng.',
  },
  {
    id: 'food_crocodile',
    name: 'Thịt Tươi',
    species: 'crocodile',
    speciesLabel: 'Dành riêng cho Cá Sấu',
    emoji: '🥩',
    price: 150,
    combo5Price: 600,
    expGain: 20,
    description: 'Thịt tươi hảo hạng giàu năng lượng. Chỉ dành riêng cho Cá Sấu Đầm Lầy.',
  },
  {
    id: 'food_bird',
    name: 'Sâu Béo',
    species: 'bird',
    speciesLabel: 'Dành riêng cho Chim',
    emoji: '🐛',
    price: 150,
    combo5Price: 600,
    expGain: 20,
    description: 'Sâu béo tươi ngon giúp giữ sức bay cao. Chỉ dành riêng cho Chim Xanh.',
  }
];
const PET_FOOD_MAP = new Map(PET_FOOD_CATALOG.map(f => [f.id, f]));

const PET_HOUSE_CATALOG = [
  {
    id: 'house_park',
    name: 'Nhà Gỗ Công Viên',
    theme: 'park',
    emoji: '🏡',
    imageUrl: '/img/houses/house-park.webp',
    price: 3000,
    description: 'Ngôi nhà gỗ mái ngói xanh ấm cúng phong cách Ghibli, cực hợp đặt trên bãi cỏ xanh.',
  },
  {
    id: 'house_forest',
    name: 'Nhà Nấm Rừng Xanh',
    theme: 'forest',
    emoji: '🍄',
    imageUrl: '/img/houses/house-forest.webp',
    price: 4500,
    description: 'Căn chòi nấm đỏ chấm bi cổ tích tỏa ánh đèn vàng dịu giữa khu rừng.',
  },
  {
    id: 'house_desert',
    name: 'Lều Cát Hoàng Hôn',
    theme: 'desert',
    emoji: '⛺',
    imageUrl: '/img/houses/house-desert.webp',
    price: 4000,
    description: 'Lều vải thổ cẩm thoáng mát, nổi bật giữa nắng vàng sa mạc.',
  },
  {
    id: 'house_swamp',
    name: 'Chòi Gỗ Ven Hồ',
    theme: 'swamp',
    emoji: '🏯',
    imageUrl: '/img/houses/house-swamp.webp',
    price: 5000,
    description: 'Nhà gỗ mộc mạc treo đèn lồng ấm áp, đặt trên bờ ngắm đầm lầy cực chill.',
  }
];
const PET_HOUSE_MAP = new Map(PET_HOUSE_CATALOG.map(h => [h.id, h]));

const PET_MAX_LEVEL = 5;
const PET_UPGRADE_COSTS = { 1: 2000, 2: 4000, 3: 7000, 4: 12000 };
const PET_EXP_THRESHOLDS = [0, 100, 300, 600, 1000]; // Lv1..Lv5 (mỗi lần ăn +20 EXP -> 5, 15, 30, 50 lần ăn)
const PET_HUNGRY_AFTER_MS = 6 * 60 * 60 * 1000; // 6 tiếng không ăn -> sad

function calcPetLevelFromExp(currentLevel, exp) {
  let lv = Math.max(1, Math.min(PET_MAX_LEVEL, Number(currentLevel) || 1));
  const e = Math.max(0, Number(exp) || 0);
  for (let i = PET_EXP_THRESHOLDS.length - 1; i >= 0; i--) {
    if (e >= PET_EXP_THRESHOLDS[i]) {
      lv = Math.max(lv, i + 1);
      break;
    }
  }
  return Math.min(PET_MAX_LEVEL, lv);
}

async function getUserPetShopState(telegramId) {
  const id = String(telegramId || '').trim();
  const wallet = await ensureGameWallet(id);
  const [ownedRes, foodRes, houseRes] = await Promise.all([
    pool.query(`
      SELECT
        pet_id AS "petId",
        is_equipped AS "isEquipped",
        COALESCE(level, 1) AS level,
        nickname,
        COALESCE(exp, 0) AS exp,
        last_fed_at AS "lastFedAt",
        purchased_at AS "purchasedAt"
      FROM user_pets
      WHERE telegram_id = $1
      ORDER BY purchased_at ASC
    `, [id]),
    pool.query(`
      SELECT food_id AS "foodId", quantity
      FROM user_pet_foods
      WHERE telegram_id = $1 AND quantity > 0
    `, [id]),
    pool.query(`
      SELECT house_id AS "houseId", pos_x AS "posX", pos_y AS "posY", is_placed AS "isPlaced"
      FROM user_pet_houses
      WHERE telegram_id = $1
      ORDER BY purchased_at ASC
    `, [id]),
  ]);

  const ownedPetIds = [];
  const petLevels = {};
  const petNicknames = {};
  const petExps = {};
  const petLastFedAt = {};
  let equippedPetId = null;
  for (const row of ownedRes.rows) {
    if (!PET_CATALOG_MAP.has(row.petId)) continue;
    ownedPetIds.push(row.petId);
    petLevels[row.petId] = Math.max(1, Math.min(PET_MAX_LEVEL, Number(row.level) || 1));
    if (row.nickname) petNicknames[row.petId] = row.nickname;
    petExps[row.petId] = Number(row.exp) || 0;
    petLastFedAt[row.petId] = row.lastFedAt ? new Date(row.lastFedAt).toISOString() : null;
    if (row.isEquipped) equippedPetId = row.petId;
  }

  const foodInventory = {};
  for (const row of foodRes.rows) {
    if (PET_FOOD_MAP.has(row.foodId)) {
      foodInventory[row.foodId] = Math.max(0, Number(row.quantity) || 0);
    }
  }

  const ownedHouseIds = [];
  let placedHouse = null;
  for (const row of houseRes.rows) {
    if (!PET_HOUSE_MAP.has(row.houseId)) continue;
    ownedHouseIds.push(row.houseId);
    if (row.isPlaced && Number.isFinite(Number(row.posX)) && Number.isFinite(Number(row.posY))) {
      placedHouse = {
        houseId: row.houseId,
        posX: Number(row.posX),
        posY: Number(row.posY),
      };
    }
  }

  return {
    balance: wallet.balance,
    catalog: PET_CATALOG,
    ownedPetIds,
    petLevels,
    petNicknames,
    petExps,
    petLastFedAt,
    upgradeCosts: PET_UPGRADE_COSTS,
    maxLevel: PET_MAX_LEVEL,
    equippedPetId,
    foodCatalog: PET_FOOD_CATALOG,
    foodInventory,
    houseCatalog: PET_HOUSE_CATALOG,
    ownedHouseIds,
    placedHouse,
  };
}

app.post('/api/pet-shop/state', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
  }
  try {
    const state = await getUserPetShopState(String(auth.user.id));
    return res.json({ success: true, ...state });
  } catch (error) {
    console.error('❌ Lỗi tải trạng thái Pet Shop:', error);
    return res.status(500).json({ success: false, message: 'Không thể tải Cửa hàng Pet lúc này.' });
  }
});

app.post('/api/pet-shop/buy', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
  }
  const telegramId = String(auth.user.id);
  const petId = String(req.body?.petId || '').trim();
  const pet = PET_CATALOG_MAP.get(petId);
  if (!pet) {
    return res.status(404).json({ success: false, message: 'Pet này không tồn tại trong cửa hàng.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await ensureGameWallet(telegramId, client);

    const existing = await client.query(
      'SELECT 1 FROM user_pets WHERE telegram_id = $1 AND pet_id = $2 LIMIT 1',
      [telegramId, petId]
    );
    if (existing.rowCount > 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: `Bạn đã sở hữu ${pet.name} rồi!` });
    }

    const debit = await client.query(`
      UPDATE game_wallets
      SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1 AND balance >= $2
      RETURNING balance, matches_won AS "matchesWon"
    `, [telegramId, pet.price]);

    if (debit.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        success: false,
        message: `Ví bạn không đủ ${formatCoinVi(pet.price)} Xu để mua ${pet.name}!`
      });
    }

    const ownedCountRes = await client.query(
      'SELECT COUNT(*)::int AS cnt FROM user_pets WHERE telegram_id = $1',
      [telegramId]
    );
    const autoEquip = (Number(ownedCountRes.rows[0]?.cnt) || 0) === 0;

    await client.query(`
      INSERT INTO user_pets (telegram_id, pet_id, is_equipped)
      VALUES ($1, $2, $3)
    `, [telegramId, petId, autoEquip]);

    await client.query('COMMIT');

    const newBalance = Math.max(0, Number(debit.rows[0]?.balance) || 0);
    io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
      telegramId,
      balance: newBalance,
      matchesWon: Number(debit.rows[0]?.matchesWon) || 0
    });

    const state = await getUserPetShopState(telegramId);
    refreshOnlineUserPet(telegramId).then((changed) => {
      if (changed) broadcastOnlineSummary();
    }).catch(() => {});
    return res.json({
      success: true,
      message: autoEquip
        ? `🎉 Đã mua & trang bị ${pet.name} thành công!`
        : `🎉 Đã mua ${pet.name} thành công!`,
      ...state,
    });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('❌ Lỗi mua Pet:', error);
    return res.status(500).json({ success: false, message: 'Không thể mua Pet lúc này.' });
  } finally {
    client.release();
  }
});

app.post('/api/pet-shop/equip', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
  }
  const telegramId = String(auth.user.id);
  const petId = req.body?.petId === null || req.body?.petId === '' ? null : String(req.body?.petId || '').trim();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (petId) {
      const owned = await client.query(
        'SELECT 1 FROM user_pets WHERE telegram_id = $1 AND pet_id = $2 LIMIT 1',
        [telegramId, petId]
      );
      if (owned.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, message: 'Bạn chưa sở hữu Pet này!' });
      }
    }

    await client.query(
      'UPDATE user_pets SET is_equipped = FALSE WHERE telegram_id = $1',
      [telegramId]
    );
    if (petId) {
      await client.query(
        'UPDATE user_pets SET is_equipped = TRUE WHERE telegram_id = $1 AND pet_id = $2',
        [telegramId, petId]
      );
    }
    await client.query('COMMIT');

    const state = await getUserPetShopState(telegramId);
    refreshOnlineUserPet(telegramId).then((changed) => {
      if (changed) broadcastOnlineSummary();
    }).catch(() => {});
    const petName = petId ? (PET_CATALOG_MAP.get(petId)?.name || 'Pet') : '';
    return res.json({
      success: true,
      message: petId ? `🐾 Đã trang bị ${petName}!` : 'Đã bỏ trang bị Pet.',
      ...state,
    });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('❌ Lỗi trang bị Pet:', error);
    return res.status(500).json({ success: false, message: 'Không thể cập nhật trang bị Pet.' });
  } finally {
    client.release();
  }
});

app.post('/api/pet-shop/upgrade', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
  }
  const telegramId = String(auth.user.id);
  const petId = String(req.body?.petId || '').trim();
  const pet = PET_CATALOG_MAP.get(petId);
  if (!pet) {
    return res.status(404).json({ success: false, message: 'Pet không tồn tại.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await ensureGameWallet(telegramId, client);

    const petRes = await client.query(
      'SELECT COALESCE(level, 1) AS level FROM user_pets WHERE telegram_id = $1 AND pet_id = $2 FOR UPDATE',
      [telegramId, petId]
    );
    if (petRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Bạn chưa sở hữu Pet này!' });
    }
    const currentLevel = Math.max(1, Number(petRes.rows[0].level) || 1);
    if (currentLevel >= PET_MAX_LEVEL) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: `${pet.name} đã đạt cấp tối đa (Lv.${PET_MAX_LEVEL})!` });
    }
    const cost = PET_UPGRADE_COSTS[currentLevel] || 12000;
    const debit = await client.query(`
      UPDATE game_wallets
      SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1 AND balance >= $2
      RETURNING balance, matches_won AS "matchesWon"
    `, [telegramId, cost]);

    if (debit.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        success: false,
        message: `Ví bạn không đủ ${formatCoinVi(cost)} Xu để nâng cấp ${pet.name} lên Lv.${currentLevel + 1}!`
      });
    }

    const nextLevel = currentLevel + 1;
    await client.query(
      'UPDATE user_pets SET level = $3 WHERE telegram_id = $1 AND pet_id = $2',
      [telegramId, petId, nextLevel]
    );
    await client.query('COMMIT');

    const newBalance = Math.max(0, Number(debit.rows[0]?.balance) || 0);
    io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
      telegramId,
      balance: newBalance,
      matchesWon: Number(debit.rows[0]?.matchesWon) || 0
    });

    const state = await getUserPetShopState(telegramId);
    refreshOnlineUserPet(telegramId).then((changed) => {
      if (changed) broadcastOnlineSummary();
    }).catch(() => {});
    return res.json({
      success: true,
      message: `✨ Đã nâng cấp ${pet.name} lên Lv.${nextLevel}!`,
      ...state,
    });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('❌ Lỗi nâng cấp Pet:', error);
    return res.status(500).json({ success: false, message: 'Không thể nâng cấp Pet lúc này.' });
  } finally {
    client.release();
  }
});

app.post('/api/pet-shop/rename', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
  }
  const telegramId = String(auth.user.id);
  const petId = String(req.body?.petId || '').trim();
  if (!PET_CATALOG_MAP.has(petId)) {
    return res.status(400).json({ success: false, message: 'Pet không tồn tại.' });
  }
  const rawName = String(req.body?.nickname || '').replace(/[\r\n\t]+/g, ' ').trim();
  if (rawName.length > 20) {
    return res.status(400).json({ success: false, message: 'Tên Pet tối đa 20 ký tự!' });
  }
  const nickname = rawName.length > 0 ? rawName : null;

  try {
    const upd = await pool.query(
      'UPDATE user_pets SET nickname = $3 WHERE telegram_id = $1 AND pet_id = $2 RETURNING pet_id',
      [telegramId, petId, nickname]
    );
    if (upd.rowCount === 0) {
      return res.status(400).json({ success: false, message: 'Bạn chưa sở hữu Pet này!' });
    }
    const state = await getUserPetShopState(telegramId);
    refreshOnlineUserPet(telegramId).then((changed) => {
      if (changed) broadcastOnlineSummary();
    }).catch(() => {});
    io.to('petheaven:world').emit('petheaven:petUpdated', { telegramId, petId, nickname });
    return res.json({
      success: true,
      message: nickname ? `✏️ Đã đặt tên Pet thành "${nickname}"!` : '✏️ Đã khôi phục tên mặc định cho Pet!',
      ...state,
    });
  } catch (error) {
    console.error('❌ Lỗi đặt tên Pet:', error);
    return res.status(500).json({ success: false, message: 'Không thể đặt tên Pet lúc này.' });
  }
});

app.post('/api/pet-shop/buy-food', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
  }
  const telegramId = String(auth.user.id);
  const foodId = String(req.body?.foodId || '').trim();
  const qty = Math.max(1, Math.min(20, Number.parseInt(req.body?.quantity, 10) || 1));
  const food = PET_FOOD_MAP.get(foodId);
  if (!food) {
    return res.status(400).json({ success: false, message: 'Loại thức ăn không tồn tại.' });
  }
  const combo5Price = Number(food.combo5Price) || Math.round(food.price * 5 * 0.8);
  const totalCost = Math.floor(qty / 5) * combo5Price + (qty % 5) * food.price;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await ensureGameWallet(telegramId, client);
    const debit = await client.query(`
      UPDATE game_wallets
      SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1 AND balance >= $2
      RETURNING balance, matches_won AS "matchesWon"
    `, [telegramId, totalCost]);
    if (debit.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        success: false,
        message: `Ví bạn không đủ ${formatCoinVi(totalCost)} Xu để mua ${qty}x ${food.name}!`
      });
    }
    await client.query(`
      INSERT INTO user_pet_foods (telegram_id, food_id, quantity, updated_at)
      VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
      ON CONFLICT (telegram_id, food_id)
      DO UPDATE SET quantity = user_pet_foods.quantity + EXCLUDED.quantity, updated_at = CURRENT_TIMESTAMP
    `, [telegramId, foodId, qty]);
    await client.query('COMMIT');

    const newBalance = Math.max(0, Number(debit.rows[0]?.balance) || 0);
    io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
      telegramId,
      balance: newBalance,
      matchesWon: Number(debit.rows[0]?.matchesWon) || 0
    });

    const state = await getUserPetShopState(telegramId);
    refreshOnlineUserPet(telegramId).then((changed) => {
      if (changed) broadcastOnlineSummary();
    }).catch(() => {});
    return res.json({
      success: true,
      message: `${food.emoji} Đã mua ${qty}x ${food.name} (-${formatCoinVi(totalCost)} Xu)!`,
      ...state,
    });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('❌ Lỗi mua thức ăn Pet:', error);
    return res.status(500).json({ success: false, message: 'Không thể mua thức ăn lúc này.' });
  } finally {
    client.release();
  }
});

app.post('/api/pet-shop/buy-house', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
  }
  const telegramId = String(auth.user.id);
  const houseId = String(req.body?.houseId || '').trim();
  const house = PET_HOUSE_MAP.get(houseId);
  if (!house) {
    return res.status(400).json({ success: false, message: 'Mẫu Pet House không tồn tại.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await ensureGameWallet(telegramId, client);
    const exists = await client.query(
      'SELECT 1 FROM user_pet_houses WHERE telegram_id = $1 AND house_id = $2',
      [telegramId, houseId]
    );
    if (exists.rowCount > 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: `Bạn đã sở hữu ${house.name} rồi!` });
    }
    const debit = await client.query(`
      UPDATE game_wallets
      SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1 AND balance >= $2
      RETURNING balance, matches_won AS "matchesWon"
    `, [telegramId, house.price]);
    if (debit.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        success: false,
        message: `Ví bạn không đủ ${formatCoinVi(house.price)} Xu để mua ${house.name}!`
      });
    }
    await client.query(
      'INSERT INTO user_pet_houses (telegram_id, house_id, is_placed) VALUES ($1, $2, FALSE)',
      [telegramId, houseId]
    );
    await client.query('COMMIT');

    const newBalance = Math.max(0, Number(debit.rows[0]?.balance) || 0);
    io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
      telegramId,
      balance: newBalance,
      matchesWon: Number(debit.rows[0]?.matchesWon) || 0
    });

    const state = await getUserPetShopState(telegramId);
    refreshOnlineUserPet(telegramId).then((changed) => {
      if (changed) broadcastOnlineSummary();
    }).catch(() => {});
    return res.json({
      success: true,
      message: `${house.emoji} Chúc mừng! Bạn đã mua ${house.name}. Vào Pet Heaven để kéo thả đặt nhà nhé!`,
      ...state,
    });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('❌ Lỗi mua Pet House:', error);
    return res.status(500).json({ success: false, message: 'Không thể mua Pet House lúc này.' });
  } finally {
    client.release();
  }
});

// ==================== PET HEAVEN (2D GHIBLI ISLAND WORLD) ====================
const PET_HEAVEN_WORLD = {
  width: 2400,
  height: 1800,
  // Đường bờ biển bao quanh Đảo Thiên Đường mới (khớp ảnh pet-heaven-map.webp 1024x768 -> 2400x1800)
  islandPolygon: [
    [340, 210], [670, 185], [965, 290], [1190, 185],
    [1600, 140], [1985, 175], [2110, 410], [2110, 680],
    [2035, 880], [2170, 1170], [2100, 1435], [1835, 1525],
    [1465, 1530], [1155, 1610], [875, 1650], [560, 1620],
    [385, 1480], [310, 1275], [225, 1020], [275, 765],
    [265, 445]
  ],
  coastalWaterMargin: 110,
  waterZones: [
    // Hồ Đầm Lầy chính phía Đông Nam đảo
    { id: 'swamp_main', cx: 1620, cy: 1170, rx: 205, ry: 135 },
  ],
  // Vách đá đứng ngăn cách các tầng đảo (chừa lối cầu thang đá tại ~1495, 695 lên rừng)
  cliffZones: [
    { x: 1150, y: 585, r: 44 },
    { x: 1245, y: 630, r: 44 },
    { x: 1345, y: 668, r: 44 },
    { x: 1650, y: 745, r: 44 },
    { x: 1755, y: 758, r: 44 },
    { x: 1860, y: 762, r: 44 },
    { x: 1965, y: 760, r: 44 },
    { x: 2060, y: 748, r: 44 },
    { x: 315, y: 970, r: 46 },
    { x: 415, y: 1005, r: 46 },
    { x: 520, y: 1045, r: 46 },
    { x: 620, y: 1082, r: 44 },
  ],
  obstacles: [
    // Bờ Tây Bắc & Bãi Cát Tây (bao phủ cả gốc và tán/ngọn cây)
    { x: 315, y: 195, r: 78, type: 'palm_tree' },
    { x: 615, y: 145, r: 78, type: 'palm_tree' },
    { x: 965, y: 225, r: 72, type: 'palm_tree' },
    { x: 245, y: 495, r: 68, type: 'desert_rock' },
    { x: 465, y: 740, r: 72, type: 'palm_tree' },
    { x: 590, y: 915, r: 58, type: 'bush' },
    // Rừng cây trên đồi Đông Bắc (bao phủ cả thân & ngọn tán lá)
    { x: 1055, y: 375, r: 84, type: 'forest_tree' },
    { x: 1255, y: 205, r: 88, type: 'forest_tree' },
    { x: 1385, y: 345, r: 76, type: 'forest_tree' },
    { x: 1525, y: 210, r: 88, type: 'forest_tree' },
    { x: 1795, y: 190, r: 88, type: 'forest_tree' },
    { x: 2020, y: 255, r: 88, type: 'forest_tree' },
    { x: 2075, y: 500, r: 84, type: 'forest_tree' },
    { x: 1920, y: 685, r: 58, type: 'bush' },
    // Bờ Nam, Xương rồng & Đông Nam
    { x: 365, y: 1155, r: 82, type: 'palm_tree' },
    { x: 350, y: 1475, r: 58, type: 'desert_rock' },
    { x: 895, y: 1425, r: 76, type: 'palm_tree' },
    { x: 1140, y: 1545, r: 76, type: 'cactus' },
    { x: 2065, y: 1165, r: 84, type: 'forest_tree' },
    { x: 1985, y: 1415, r: 66, type: 'bush' },
  ],
};

function isPointInIslandPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect = ((yi > y) !== (yj > y)) &&
      (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function validatePetHousePlacement(posX, posY, ownerTelegramId, placedHouses) {
  const x = Math.round(Number(posX));
  const y = Math.round(Number(posY));
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return { valid: false, message: 'Tọa độ đặt nhà không hợp lệ.' };
  }
  if (x < 90 || x > PET_HEAVEN_WORLD.width - 90 || y < 100 || y > PET_HEAVEN_WORLD.height - 90) {
    return { valid: false, message: 'Không thể đặt nhà sát mép bản đồ!' };
  }
  if (!isPointInIslandPolygon(x, y, PET_HEAVEN_WORLD.islandPolygon)) {
    return { valid: false, message: '🌊 Chỉ được đặt Pet House trên đất liền của đảo!' };
  }
  const houseR = 54;
  for (const wz of PET_HEAVEN_WORLD.waterZones) {
    const dx = (x - wz.cx) / (wz.rx + houseR);
    const dy = (y - wz.cy) / (wz.ry + houseR);
    if (dx * dx + dy * dy <= 1) {
      return { valid: false, message: '🌊 Không thể đặt Pet House lên mặt nước!' };
    }
  }
  for (const cliff of PET_HEAVEN_WORLD.cliffZones || []) {
    if (Math.hypot(x - cliff.x, y - cliff.y) < cliff.r + houseR * 0.75) {
      return { valid: false, message: '⛰️ Không thể đặt Pet House lên vách đá!' };
    }
  }
  for (const obs of PET_HEAVEN_WORLD.obstacles) {
    const dist = Math.hypot(x - obs.x, y - obs.y);
    if (dist < obs.r + houseR) {
      return { valid: false, message: '🌳 Vị trí này đang vướng cây hoặc đá trên đảo!' };
    }
  }
  for (const h of placedHouses) {
    if (String(h.telegramId) === String(ownerTelegramId)) continue;
    const dist = Math.hypot(x - Number(h.posX), y - Number(h.posY));
    if (dist < 118) {
      return { valid: false, message: '🏠 Vị trí này quá sát Pet House của người chơi khác!' };
    }
  }
  return { valid: true, x, y };
}

async function getPetHeavenWorldSnapshot(viewerTelegramId) {
  const [petsRes, housesRes, foodRes, myHousesRes] = await Promise.all([
    pool.query(`
      SELECT
        up.telegram_id AS "ownerId",
        up.pet_id AS "petId",
        COALESCE(up.level, 1) AS level,
        up.nickname,
        COALESCE(up.exp, 0) AS exp,
        up.last_fed_at AS "lastFedAt",
        up.is_equipped AS "isEquipped",
        NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS "fullName",
        u.username AS "username"
      FROM user_pets up
      LEFT JOIN users u ON u.telegram_id = up.telegram_id
      ORDER BY up.purchased_at ASC
      LIMIT 120
    `),
    pool.query(`
      SELECT
        uh.telegram_id AS "telegramId",
        uh.house_id AS "houseId",
        uh.pos_x AS "posX",
        uh.pos_y AS "posY",
        COALESCE(uh.flip_x, FALSE) AS "flipX",
        NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS "fullName",
        u.username AS "username"
      FROM user_pet_houses uh
      LEFT JOIN users u ON u.telegram_id = uh.telegram_id
      WHERE uh.is_placed = TRUE AND uh.pos_x IS NOT NULL AND uh.pos_y IS NOT NULL
    `),
    viewerTelegramId ? pool.query(`
      SELECT food_id AS "foodId", quantity
      FROM user_pet_foods
      WHERE telegram_id = $1 AND quantity > 0
    `, [viewerTelegramId]) : Promise.resolve({ rows: [] }),
    viewerTelegramId ? pool.query(`
      SELECT house_id AS "houseId", pos_x AS "posX", pos_y AS "posY", is_placed AS "isPlaced"
      FROM user_pet_houses
      WHERE telegram_id = $1
    `, [viewerTelegramId]) : Promise.resolve({ rows: [] }),
  ]);

  const nowMs = Date.now();
  const pets = [];
  for (const row of petsRes.rows) {
    const cat = PET_CATALOG_MAP.get(row.petId);
    if (!cat) continue;
    const ownerName = row.fullName || (row.username ? `@${row.username}` : '') || `User #${String(row.ownerId).slice(-4)}`;
    const lastFedMs = row.lastFedAt ? new Date(row.lastFedAt).getTime() : nowMs;
    const isHungry = (nowMs - lastFedMs) >= PET_HUNGRY_AFTER_MS;
    pets.push({
      ownerId: String(row.ownerId),
      ownerName,
      petId: cat.id,
      species: cat.species,
      defaultName: cat.name,
      nickname: row.nickname || null,
      displayName: row.nickname || cat.name,
      spriteUrl: cat.spriteUrl,
      level: Math.max(1, Math.min(PET_MAX_LEVEL, Number(row.level) || 1)),
      exp: Number(row.exp) || 0,
      lastFedAt: new Date(lastFedMs).toISOString(),
      isHungry,
    });
  }

  const houses = [];
  for (const row of housesRes.rows) {
    const hCat = PET_HOUSE_MAP.get(row.houseId);
    if (!hCat) continue;
    const ownerName = row.fullName || (row.username ? `@${row.username}` : '') || `User #${String(row.telegramId).slice(-4)}`;
    houses.push({
      telegramId: String(row.telegramId),
      ownerName,
      houseId: hCat.id,
      name: hCat.name,
      theme: hCat.theme,
      emoji: hCat.emoji,
      imageUrl: hCat.imageUrl,
      posX: Number(row.posX),
      posY: Number(row.posY),
      flipX: Boolean(row.flipX),
    });
  }

  const myFoodInventory = {};
  for (const row of foodRes.rows) {
    if (PET_FOOD_MAP.has(row.foodId)) myFoodInventory[row.foodId] = Number(row.quantity) || 0;
  }

  // Tính thu nhập Xu theo giờ từ Pet sở hữu: truy vấn trực tiếp theo viewerTelegramId
  // để không bị sai lệch khi tổng Pet toàn server vượt quá LIMIT 120 của bản đồ.
  let petIncome = { hourlyRate: 0, pendingCoins: 0, nextClaimInSec: 0, ownedCount: 0 };
  if (viewerTelegramId) {
    const [myPetsRes, wRes] = await Promise.all([
      pool.query(
        'SELECT pet_id AS "petId", purchased_at AS "purchasedAt" FROM user_pets WHERE telegram_id = $1',
        [viewerTelegramId]
      ),
      pool.query(
        'SELECT last_pet_income_at AS "lastIncomeAt" FROM game_wallets WHERE telegram_id = $1',
        [viewerTelegramId]
      )
    ]);

    let hourlyRate = 0;
    let earliestMs = null;
    for (const row of myPetsRes.rows) {
      const cat = PET_CATALOG_MAP.get(row.petId);
      if (!cat) continue;
      hourlyRate += cat.rarity === 'legendary' ? 100 : 75;
      const pMs = row.purchasedAt ? new Date(row.purchasedAt).getTime() : nowMs;
      if (earliestMs === null || pMs < earliestMs) earliestMs = pMs;
    }
    if (hourlyRate > 0) {
      const baseMs = wRes.rows[0]?.lastIncomeAt
        ? new Date(wRes.rows[0].lastIncomeAt).getTime()
        : (earliestMs || nowMs);
      const elapsedMs = Math.max(0, nowMs - baseMs);
      const hourMs = 60 * 60 * 1000;
      const fullHours = Math.min(24, Math.floor(elapsedMs / hourMs));
      const pendingCoins = fullHours * hourlyRate;
      const nextClaimInSec = fullHours >= 1 ? 0 : Math.ceil((hourMs - (elapsedMs % hourMs)) / 1000);
      petIncome = { hourlyRate, pendingCoins, nextClaimInSec, ownedCount: myPetsRes.rowCount };
    }
  }

  const myOwnedHouseIds = [];
  let myPlacedHouse = null;
  for (const row of myHousesRes.rows) {
    if (!PET_HOUSE_MAP.has(row.houseId)) continue;
    myOwnedHouseIds.push(row.houseId);
    if (row.isPlaced && Number.isFinite(Number(row.posX)) && Number.isFinite(Number(row.posY))) {
      myPlacedHouse = { houseId: row.houseId, posX: Number(row.posX), posY: Number(row.posY) };
    }
  }

  return {
    world: PET_HEAVEN_WORLD,
    pets,
    houses,
    foodCatalog: PET_FOOD_CATALOG,
    houseCatalog: PET_HOUSE_CATALOG,
    myFoodInventory,
    myOwnedHouseIds,
    myPlacedHouse,
    petIncome,
    expThresholds: PET_EXP_THRESHOLDS,
    maxLevel: PET_MAX_LEVEL,
  };
}

app.post('/api/pet-heaven/state', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
  }
  const telegramId = String(auth.user.id);
  const displayName = [auth.user.first_name, auth.user.last_name].filter(Boolean).join(' ').trim() || auth.user.username || 'Người chơi';
  try {
    const snapshot = await getPetHeavenWorldSnapshot(telegramId);
    return res.json({ success: true, myTelegramId: telegramId, myName: displayName, ...snapshot });
  } catch (error) {
    console.error('❌ Lỗi tải Pet Heaven:', error);
    return res.status(500).json({ success: false, message: 'Không thể tải bản đồ Pet Heaven lúc này.' });
  }
});

app.post('/api/pet-heaven/feed', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
  }
  const feederId = String(auth.user.id);
  const feederName = [auth.user.first_name, auth.user.last_name].filter(Boolean).join(' ').trim() || auth.user.username || 'Người bạn';
  const ownerId = String(req.body?.ownerId || '').trim();
  const petId = String(req.body?.petId || '').trim();
  const foodId = String(req.body?.foodId || '').trim();

  const petCat = PET_CATALOG_MAP.get(petId);
  const food = PET_FOOD_MAP.get(foodId);
  if (!petCat || !food || !ownerId) {
    return res.status(400).json({ success: false, message: 'Thông tin Pet hoặc thức ăn không hợp lệ.' });
  }
  if (petCat.species !== food.species) {
    return res.status(400).json({
      success: false,
      message: `🚫 ${food.name} (${food.speciesLabel}) không thể cho ${petCat.name} ăn!`
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const petRes = await client.query(
      'SELECT COALESCE(level, 1) AS level, COALESCE(exp, 0) AS exp, nickname FROM user_pets WHERE telegram_id = $1 AND pet_id = $2 FOR UPDATE',
      [ownerId, petId]
    );
    if (petRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Không tìm thấy bé Pet này trong Pet Heaven!' });
    }
    const dec = await client.query(`
      UPDATE user_pet_foods
      SET quantity = quantity - 1, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1 AND food_id = $2 AND quantity >= 1
      RETURNING quantity
    `, [feederId, foodId]);
    if (dec.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: `Bạn đã hết ${food.name}! Hãy ghé Pet Shop để mua thêm nhé.` });
    }

    const oldLevel = Math.max(1, Number(petRes.rows[0].level) || 1);
    const newExp = (Number(petRes.rows[0].exp) || 0) + food.expGain;
    const newLevel = calcPetLevelFromExp(oldLevel, newExp);
    const leveledUp = newLevel > oldLevel;
    const nowIso = new Date().toISOString();

    await client.query(
      'UPDATE user_pets SET exp = $3, level = $4, last_fed_at = CURRENT_TIMESTAMP WHERE telegram_id = $1 AND pet_id = $2',
      [ownerId, petId, newExp, newLevel]
    );
    await client.query('COMMIT');

    const petDisplayName = petRes.rows[0].nickname || petCat.name;
    const eventPayload = {
      ownerId,
      petId,
      feederId,
      feederName,
      foodId,
      foodEmoji: food.emoji,
      newExp,
      newLevel,
      leveledUp,
      lastFedAt: nowIso,
    };
    io.to('petheaven:world').emit('petheaven:petFed', eventPayload);

    return res.json({
      success: true,
      message: leveledUp
        ? `🎉 ${petDisplayName} ăn ${food.emoji} ngon lành và thăng cấp lên Lv.${newLevel} (to hơn nữa)!`
        : `💖 ${petDisplayName} rất thích ${food.emoji} và nhảy lên cảm ơn ${feederName}! (+${food.expGain} EXP)`,
      remainingQty: Number(dec.rows[0].quantity) || 0,
      ...eventPayload,
    });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('❌ Lỗi cho Pet ăn:', error);
    return res.status(500).json({ success: false, message: 'Không thể cho Pet ăn lúc này.' });
  } finally {
    client.release();
  }
});

app.post('/api/pet-heaven/place-house', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
  }
  const telegramId = String(auth.user.id);
  const houseId = String(req.body?.houseId || '').trim();
  const house = PET_HOUSE_MAP.get(houseId);
  if (!house) {
    return res.status(400).json({ success: false, message: 'Mẫu Pet House không hợp lệ.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ownCheck = await client.query(
      'SELECT 1 FROM user_pet_houses WHERE telegram_id = $1 AND house_id = $2',
      [telegramId, houseId]
    );
    if (ownCheck.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Bạn chưa sở hữu mẫu Pet House này!' });
    }
    const existingRes = await client.query(
      'SELECT telegram_id AS "telegramId", pos_x AS "posX", pos_y AS "posY" FROM user_pet_houses WHERE is_placed = TRUE'
    );
    const check = validatePetHousePlacement(req.body?.posX, req.body?.posY, telegramId, existingRes.rows);
    if (!check.valid) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: check.message });
    }

    const flipX = Boolean(req.body?.flipX);
    // Mỗi user tối đa 1 căn nhà trên map -> thu hồi căn cũ (nếu có) trước khi đặt căn mới
    await client.query(
      'UPDATE user_pet_houses SET is_placed = FALSE, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = $1',
      [telegramId]
    );
    await client.query(
      'UPDATE user_pet_houses SET is_placed = TRUE, pos_x = $3, pos_y = $4, flip_x = $5, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = $1 AND house_id = $2',
      [telegramId, houseId, check.x, check.y, flipX]
    );
    await client.query('COMMIT');

    const ownerName = [auth.user.first_name, auth.user.last_name].filter(Boolean).join(' ').trim() || auth.user.username || 'Người chơi';
    const houseData = {
      telegramId,
      ownerName,
      houseId: house.id,
      name: house.name,
      theme: house.theme,
      emoji: house.emoji,
      imageUrl: house.imageUrl,
      posX: check.x,
      posY: check.y,
      flipX,
    };
    io.to('petheaven:world').emit('petheaven:houseUpdated', { action: 'place', house: houseData });

    return res.json({
      success: true,
      message: `🏠 Đã đặt ${house.name} tại Pet Heaven!`,
      placedHouse: { houseId: house.id, posX: check.x, posY: check.y, flipX },
    });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('❌ Lỗi đặt Pet House:', error);
    return res.status(500).json({ success: false, message: 'Không thể đặt Pet House lúc này.' });
  } finally {
    client.release();
  }
});

app.post('/api/pet-heaven/remove-house', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
  }
  const telegramId = String(auth.user.id);
  try {
    await pool.query(
      'UPDATE user_pet_houses SET is_placed = FALSE, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = $1',
      [telegramId]
    );
    io.to('petheaven:world').emit('petheaven:houseUpdated', { action: 'remove', telegramId });
    return res.json({ success: true, message: '📦 Đã thu hồi Pet House về kho!' });
  } catch (error) {
    console.error('❌ Lỗi thu hồi Pet House:', error);
    return res.status(500).json({ success: false, message: 'Không thể thu hồi Pet House lúc này.' });
  }
});

app.post('/api/pet-heaven/claim-income', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
  }
  const telegramId = String(auth.user.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await ensureGameWallet(telegramId, client);
    const petsRes = await client.query(
      'SELECT pet_id AS "petId", purchased_at AS "purchasedAt" FROM user_pets WHERE telegram_id = $1',
      [telegramId]
    );
    let hourlyRate = 0;
    let earliestMs = null;
    for (const row of petsRes.rows) {
      const cat = PET_CATALOG_MAP.get(row.petId);
      if (!cat) continue;
      hourlyRate += cat.rarity === 'legendary' ? 100 : 75;
      const pMs = row.purchasedAt ? new Date(row.purchasedAt).getTime() : Date.now();
      if (earliestMs === null || pMs < earliestMs) earliestMs = pMs;
    }
    if (hourlyRate <= 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, message: 'Bạn chưa sở hữu Pet nào để nhận Xu!' });
    }
    const wRes = await client.query(
      'SELECT balance, last_pet_income_at AS "lastIncomeAt" FROM game_wallets WHERE telegram_id = $1 FOR UPDATE',
      [telegramId]
    );
    const nowMs = Date.now();
    const baseMs = wRes.rows[0]?.lastIncomeAt ? new Date(wRes.rows[0].lastIncomeAt).getTime() : (earliestMs || nowMs);
    const hourMs = 60 * 60 * 1000;
    const fullHours = Math.min(24, Math.floor(Math.max(0, nowMs - baseMs) / hourMs));
    if (fullHours < 1) {
      await client.query('ROLLBACK');
      const remMin = Math.max(1, Math.ceil((hourMs - ((nowMs - baseMs) % hourMs)) / 60000));
      return res.status(400).json({ success: false, message: `⏳ Chưa đủ 1 giờ! Quay lại sau khoảng ${remMin} phút nữa nhé.` });
    }
    const reward = fullHours * hourlyRate;
    const upd = await client.query(`
      UPDATE game_wallets
      SET balance = balance + $2, last_pet_income_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1
      RETURNING balance, matches_won AS "matchesWon"
    `, [telegramId, reward]);
    await client.query('COMMIT');

    const newBalance = Math.max(0, Number(upd.rows[0]?.balance) || 0);
    io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
      telegramId,
      balance: newBalance,
      matchesWon: Number(upd.rows[0]?.matchesWon) || 0
    });

    return res.json({
      success: true,
      claimed: reward,
      hours: fullHours,
      newBalance,
      petIncome: { hourlyRate, pendingCoins: 0, nextClaimInSec: 3600, ownedCount: petsRes.rowCount },
      message: `💰 Đã nhận +${formatCoinVi(reward)} Xu (${fullHours} giờ · ${formatCoinVi(hourlyRate)} Xu/giờ)!`
    });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('❌ Lỗi nhận Xu Pet Heaven:', error);
    return res.status(500).json({ success: false, message: 'Không thể nhận Xu lúc này.' });
  } finally {
    client.release();
  }
});

// ==================== SINDES (2.5D ACTION ROGUELIKE) REWARD API ====================
const sindesRewardCooldownMap = new Map();
app.post('/api/sindes/reward', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({ success: false, message: `Xác thực Telegram thất bại: ${auth.message}` });
  }
  const telegramId = String(auth.user.id);
  const now = Date.now();
  const lastClaim = sindesRewardCooldownMap.get(telegramId) || 0;
  if (now - lastClaim < 20000) {
    return res.status(429).json({ success: false, message: 'Vui lòng chờ vài giây trước khi nhận thưởng lượt mới.' });
  }

  const wavesCleared = Math.max(0, Math.min(30, Number.parseInt(req.body?.wavesCleared, 10) || 0));
  const kills = Math.max(0, Math.min(500, Number.parseInt(req.body?.kills, 10) || 0));
  const reward = Math.min(500, wavesCleared * 35 + Math.floor(kills * 2));
  if (reward <= 0) {
    return res.json({ success: true, reward: 0, message: 'Hãy vượt qua ít nhất 1 đợt quái hoặc hạ gục quái để nhận Xu!' });
  }

  sindesRewardCooldownMap.set(telegramId, now);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await ensureGameWallet(telegramId, client);
    const upd = await client.query(`
      UPDATE game_wallets
      SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1
      RETURNING balance, matches_won AS "matchesWon"
    `, [telegramId, reward]);
    await client.query('COMMIT');
    const newBalance = Math.max(0, Number(upd.rows[0]?.balance) || 0);
    io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
      telegramId,
      balance: newBalance,
      matchesWon: Number(upd.rows[0]?.matchesWon) || 0,
    });
    return res.json({
      success: true,
      reward,
      newBalance,
      message: `💰 Nhận +${formatCoinVi(reward)} Xu từ Sindes (Wave ${wavesCleared} · ${kills} hạ gục)!`,
    });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('❌ Lỗi thưởng Xu Sindes:', error);
    return res.status(500).json({ success: false, message: 'Không thể cộng Xu thưởng lúc này.' });
  } finally {
    client.release();
  }
});

// ==================== SINDES CO-OP MULTIPLAYER ENGINE ====================
const SINDES_W = 1650;
const SINDES_H = 1100;
const SINDES_PAD = 90;
const SINDES_ZONES = [
  { id: 0,  name: 'Sân Rừng Đổ Nát',   x1: 255, x2: 1365, y1: 315, y2: 925, pillars: [] },
  { id: 1,  name: 'Hang Động Pha Lê',  x1: 250, x2: 1395, y1: 305, y2: 925, pillars: [] },
  { id: 2,  name: 'Thánh Đường Boss',  x1: 260, x2: 1390, y1: 315, y2: 915, pillars: [] },
  { id: 3,  name: 'Ngôi Làng Cổ',      x1: 235, x2: 1410, y1: 295, y2: 925, pillars: [] },
  { id: 4,  name: 'Quảng Trường Làng', x1: 235, x2: 1410, y1: 295, y2: 925, pillars: [] },
  { id: 5,  name: 'Cổng Làng Cuối',    x1: 235, x2: 1410, y1: 295, y2: 925, pillars: [] },
  { id: 6,  name: 'Thủy Cung Ngoài',   x1: 235, x2: 1410, y1: 295, y2: 925, pillars: [] },
  { id: 7,  name: 'Thủy Cung Sâu',     x1: 235, x2: 1410, y1: 295, y2: 925, pillars: [] },
  { id: 8,  name: 'Điện Thần Biển',    x1: 235, x2: 1410, y1: 295, y2: 925, pillars: [] },
  { id: 9,  name: 'Đỉnh Băng Giá',     x1: 235, x2: 1410, y1: 295, y2: 925, pillars: [] },
  { id: 10, name: 'Bão Tuyết Cổ',      x1: 235, x2: 1410, y1: 295, y2: 925, pillars: [] },
  { id: 11, name: 'Ngai Vàng Băng',    x1: 235, x2: 1410, y1: 295, y2: 925, pillars: [] },
];
const SINDES_ALL_PILLARS = [];
const SINDES_MAX_FLOORS = 12;
const SINDES_MAX_LV = 12;

function getSindesExpToNext(lv) {
  return 45 + Math.max(1, lv) * 25;
}

function getSindesMonsterScale(floor, playerCount) {
  const f = Math.max(1, floor);
  const coopHp = 1 + Math.max(0, playerCount - 1) * 0.15;
  return {
    hpScale: (1 + (f - 1) * 0.24 + Math.pow(f - 1, 1.25) * 0.04) * coopHp,
    dmgScale: 1 + (f - 1) * 0.12,
  };
}

function grantSindesTeamExp(room, expAmt) {
  if (!room || expAmt <= 0) return;
  for (const p of room.players.values()) {
    if (!p.heroId) continue;
    p.lv = p.lv || 1;
    p.exp = (p.exp || 0) + expAmt;
    p.expNext = p.expNext || getSindesExpToNext(p.lv);
    while (p.lv < SINDES_MAX_LV && p.exp >= p.expNext) {
      p.exp -= p.expNext;
      p.lv += 1;
      p.expNext = getSindesExpToNext(p.lv);
      p.dmgMult += 0.08;
      p.maxHp += 12;
      if (p.alive) p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * 0.15));
      io.to(`sindes:room:${room.id}`).emit('sindes:vfx', {
        type: 'levelUp', heroId: p.heroId, x: p.x, y: p.y, lv: p.lv,
      });
    }
    if (p.lv >= SINDES_MAX_LV) p.exp = p.expNext;
  }
}
const SINDES_HEROES = {
  alaric:   { id: 'alaric',   name: 'Alaric',   role: 'Pháp sư',  maxHp: 95,  speed: 265, r: 22, atkCd: 380, sk1Cd: 4500, ultCd: 12000, shieldCd: 9000, dashCd: 2200, dmg: 18 },
  kael:     { id: 'kael',     name: 'Kael',     role: 'Kiếm sĩ',  maxHp: 130, speed: 285, r: 23, atkCd: 320, sk1Cd: 4200, ultCd: 11000, shieldCd: 9000, dashCd: 2000, dmg: 21 },
  lyra:     { id: 'lyra',     name: 'Lyra',     role: 'Cung thủ', maxHp: 100, speed: 295, r: 21, atkCd: 300, sk1Cd: 4000, ultCd: 11500, shieldCd: 9000, dashCd: 1900, dmg: 16 },
  scarlett: { id: 'scarlett', name: 'Scarlett', role: 'Thần bài', maxHp: 100, speed: 285, r: 21, atkCd: 340, sk1Cd: 4400, ultCd: 12000, shieldCd: 9000, dashCd: 2000, dmg: 19 },
  leon:     { id: 'leon',     name: 'Leon',     role: 'Tay đấm',  maxHp: 150, speed: 275, r: 24, atkCd: 360, sk1Cd: 4500, ultCd: 12000, shieldCd: 9000, dashCd: 2100, dmg: 22 },
};
const SINDES_BOONS = [
  { id: 'atk_up',        icon: '⚔️', title: 'Cuồng Nộ',     desc: '+22% Sát thương đòn đánh & chiêu' },
  { id: 'hp_up',         icon: '❤️', title: 'Sinh Lực',     desc: '+35 Máu tối đa & hồi 40 HP' },
  { id: 'spd_up',        icon: '💨', title: 'Thần Hành',    desc: '+18% Tốc độ di chuyển' },
  { id: 'cdr_up',        icon: '⚡', title: 'Thông Tuệ',    desc: '-18% Thời gian hồi chiêu' },
  { id: 'vamp',          icon: '🩸', title: 'Hút Máu',      desc: 'Hồi +6 HP mỗi khi hạ quái' },
  { id: 'thorns_shield', icon: '💥', title: 'Khiên Gai',    desc: 'Bật Khiên (D) nổ Sát thương & đẩy lùi quanh thân' },
  { id: 'dash_bomb',     icon: '🔥', title: 'Lướt Lửa',     desc: 'Lướt (Space) để lại vụ nổ lửa gây sát thương' },
  { id: 'crit_up',       icon: '🎯', title: 'Chí Mạng',     desc: '+25% Tỉ lệ Chí mạng (1.8× sát thương)' },
];

async function getSindesLeaderboard() {
  try {
    const res = await pool.query(`
      SELECT player_name, MAX(wave) AS max_wave, MAX(kills) AS max_kills, MAX(total_dmg) AS max_dmg
      FROM sindes_scores
      GROUP BY telegram_id, player_name
      ORDER BY max_wave DESC, max_dmg DESC
      LIMIT 5
    `);
    return res.rows || [];
  } catch (err) {
    console.error('[Sindes] getSindesLeaderboard error:', err);
    return [];
  }
}

const sindesRooms = new Map();
let nextSindesRoomId = 1;
let nextSindesEntityId = 1;

function createSindesPlayer(id, name) {
  return {
    id: String(id),
    name: name || 'Chiến binh',
    heroId: null,
    alive: true,
    x: 320 + (Math.random() - 0.5) * 60,
    y: 590 + (Math.random() - 0.5) * 90,
    vx: 0, vy: 0, kvx: 0, kvy: 0,
    inputX: 0, inputY: 0,
    aimX: 1, aimY: 0,
    facing: 1,
    hp: 100, maxHp: 100, speed: 275, r: 22,
    dmgMult: 1, cdMult: 1,
    lv: 1, exp: 0, expNext: getSindesExpToNext(1),
    kills: 0, totalDmg: 0,
    critChance: 0, vampHeal: 0, thornsShield: false, dashBomb: false,
    reviveProgress: 0,
    atkCdUntil: 0, sk1CdUntil: 0, ultCdUntil: 0, shieldCdUntil: 0, dashCdUntil: 0,
    shieldUntil: 0, dashUntil: 0, hitUntil: 0, atkAnimUntil: 0,
    boonPicked: false,
  };
}

function applySindesHeroStats(p, heroId) {
  const cfg = SINDES_HEROES[heroId] || SINDES_HEROES.kael;
  p.heroId = cfg.id;
  p.maxHp = cfg.maxHp;
  p.hp = cfg.maxHp;
  p.speed = cfg.speed;
  p.r = cfg.r;
  p.alive = true;
}

function findSindesRoomByUser(tid) {
  const id = String(tid || '');
  for (const r of sindesRooms.values()) {
    if (r.players.has(id)) return r;
  }
  return null;
}

function getSindesLobbyList() {
  return Array.from(sindesRooms.values()).map((r) => ({
    id: r.id,
    hostName: r.hostName,
    wave: r.wave,
    phase: r.phase,
    playerCount: r.players.size,
    maxPlayers: 4,
    players: Array.from(r.players.values()).map((p) => ({ name: p.name, heroId: p.heroId })),
  }));
}

function broadcastSindesLobby() {
  io.to('sindes:lobby').emit('sindes:lobby', { rooms: getSindesLobbyList() });
}

function spawnSindesWave(room, waveNum) {
  room.wave = waveNum;
  room.zoneIndex = (waveNum - 1) % SINDES_ZONES.length;
  const z = SINDES_ZONES[room.zoneIndex];
  const now = Date.now();
  room.monsters = [];
  room.projectiles = [];
  room.drops = [];
  room.dyingBoss = null;
  room.bossDyingUntil = 0;
  room.waveGraceUntil = now + 2500;
  room.nextSpawnAt = room.waveGraceUntil;
  room.spawnQueue = [];
  room.subWaves = [];

  // Đặt người chơi ở cửa trái sàn đấu và reset hoàn toàn input/vận tốc cũ
  let idx = 0;
  for (const p of room.players.values()) {
    if (!p.heroId) continue;
    p.x = z.x1 + 85;
    p.y = 590 + (idx - 1) * 58;
    p.inputX = 0; p.inputY = 0;
    p.vx = 0; p.vy = 0; p.kvx = 0; p.kvy = 0;
    p.dashUntil = 0;
    idx++;
  }

  const pCount = Math.max(1, room.players.size);
  const botLv = Math.min(15, waveNum + 2);
  const { hpScale, dmgScale } = getSindesMonsterScale(botLv, pCount);
  if (waveNum === 9) {
    // Tầng 9: Chỉ xuất hiện 1 mình Boss-9 (kích thước gấp 2 lần người chơi, tấn công dồn dập)
    const bHp = 62 * hpScale * 6.5 * (1 + Math.max(0, pCount - 1) * 0.25);
    room.spawnQueue.push({
      id: nextSindesEntityId++,
      kind: 'boss9',
      lv: botLv,
      isFinalBoss: false,
      isClone: false,
      hasSplit: false,
      exp: 180,
      x: z.x2 - 110,
      y: 590,
      vx: 0, vy: 0, kvx: 0, kvy: 0,
      r: 40,
      hp: Math.round(bHp), maxHp: Math.round(bHp),
      speed: 162,
      dmg: Math.round(21 * dmgScale),
      atkCdUntil: 0, hitUntil: 0, facing: -1,
    });
  } else {
    const totalCount = 5 + waveNum * 2 + (pCount - 1) * 3;
    const isBossWave = waveNum % 3 === 0;
    const isFinalFloor = waveNum >= SINDES_MAX_FLOORS;
    const numSubWaves = totalCount >= 10 ? 3 : 2;
    const allMobs = [];
    for (let i = 0; i < totalCount; i++) {
      const isElite = isBossWave && i === 0;
      let kind;
      if (isElite) kind = 'boss';
      else if (waveNum === 7) kind = i % 2 === 0 ? 'lizard_spear' : 'water_mage';
      else if (waveNum === 8) kind = i % 3 === 0 ? 'water_spirit' : (i % 3 === 1 ? 'lizard_spear' : 'water_mage');
      else kind = (waveNum >= 2 && i % 4 === 2 ? 'bomber' : (i % 3 === 0 ? 'ranger' : 'melee'));

      const kindHpMult = isElite
        ? (isFinalFloor ? 4.8 : 3.4) * (1 + Math.max(0, pCount - 1) * 0.22)
        : (kind === 'bomber' ? 0.68 : (kind === 'water_spirit' ? 1.3 : 1.05));
      const baseHp = 64 * hpScale * kindHpMult;
      const baseDmg = (kind === 'bomber' ? 19 : (isElite ? (isFinalFloor ? 25 : 20) : (kind === 'water_spirit' ? 14 : 11))) * dmgScale;
      allMobs.push({
        id: nextSindesEntityId++,
        kind,
        lv: botLv,
        isFinalBoss: Boolean(isElite && isFinalFloor),
        exp: isElite ? (65 + waveNum * 10) : ((kind === 'ranger' || kind === 'water_mage') ? 12 + waveNum * 2 : 10 + waveNum * 2),
        x: z.x2 - 80,
        y: 590 + (Math.random() - 0.5) * 180,
        vx: 0, vy: 0, kvx: 0, kvy: 0,
        r: isElite ? (isFinalFloor ? 38 : 34) : (kind === 'bomber' ? 18 : 20),
        hp: Math.round(baseHp), maxHp: Math.round(baseHp),
        speed: isElite ? (isFinalFloor ? 156 : 144) : (kind === 'bomber' ? 190 + Math.min(75, waveNum * 5) : 126 + Math.min(70, waveNum * 5)),
        dmg: Math.round(baseDmg),
        atkCdUntil: 0, hitUntil: 0, facing: -1,
      });
    }
    const perBatch = Math.ceil(allMobs.length / numSubWaves);
    room.spawnQueue = allMobs.slice(0, perBatch);
    for (let b = perBatch; b < allMobs.length; b += perBatch) {
      room.subWaves.push(allMobs.slice(b, b + perBatch));
    }
  }
}

function getSindesRoomState(room) {
  const now = Date.now();
  return {
    id: room.id,
    hostId: room.hostId,
    hostName: room.hostName,
    phase: room.phase,
    wave: room.wave,
    maxFloors: SINDES_MAX_FLOORS,
    zoneIndex: room.zoneIndex || 0,
    zoneName: (SINDES_ZONES[room.zoneIndex || 0] || SINDES_ZONES[0]).name,
    graceMs: Math.max(0, (room.waveGraceUntil || 0) - now),
    pendingMonsters: (room.spawnQueue || []).length + (room.subWaves || []).reduce((s, a) => s + a.length, 0),
    dyingBoss: (room.dyingBoss && room.bossDyingUntil > now) ? {
      kind: room.dyingBoss.kind,
      x: Math.round(room.dyingBoss.x),
      y: Math.round(room.dyingBoss.y),
      facing: room.dyingBoss.facing,
      pct: Math.max(0, Math.min(1, 1 - (room.bossDyingUntil - now) / 3000)),
    } : null,
    players: Array.from(room.players.values()).map((p) => ({
      id: p.id, name: p.name, heroId: p.heroId, alive: p.alive,
      lv: p.lv || 1, exp: p.exp || 0, expNext: p.expNext || 70,
      x: Math.round(p.x), y: Math.round(p.y), vx: Math.round(p.vx), vy: Math.round(p.vy),
      facing: p.facing, aimX: p.aimX, aimY: p.aimY, hp: Math.max(0, Math.round(p.hp)), maxHp: p.maxHp, r: p.r,
      kills: p.kills, totalDmg: Math.round(p.totalDmg || 0),
      reviveProgress: Number((p.reviveProgress || 0).toFixed(2)),
      shielded: now < p.shieldUntil,
      dashing: now < p.dashUntil,
      hitStun: now < p.hitUntil,
      attacking: now < p.atkAnimUntil,
      cds: {
        atk: Math.max(0, p.atkCdUntil - now),
        sk1: Math.max(0, p.sk1CdUntil - now),
        ult: Math.max(0, p.ultCdUntil - now),
        shield: Math.max(0, p.shieldCdUntil - now),
        dash: Math.max(0, p.dashCdUntil - now),
      },
      boonPicked: p.boonPicked,
    })),
    drops: (room.drops || []).map((d) => ({ id: d.id, kind: d.kind, x: Math.round(d.x), y: Math.round(d.y) })),
    monsters: room.monsters.map((m) => {
      const leapPct = (m.isJumpSlam && m.windupUntil && m.windupUntil > now)
        ? Math.max(0, Math.min(1, (now - m.windupStart) / Math.max(1, m.windupUntil - m.windupStart)))
        : 0;
      // Giai đoạn 0..0.32: lấy đà trên mặt đất; 0.32..1.0: phóng vút lên và bổ xuống cực nhanh!
      const airPct = leapPct > 0.32 ? (leapPct - 0.32) / 0.68 : 0;
      const leapZ = (m.isJumpSlam && m.windupUntil && m.windupUntil > now && leapPct > 0.32)
        ? Math.round(Math.sin(airPct * Math.PI) * 118)
        : 0;
      let leapFrame = null;
      if (m.isJumpSlam && m.windupUntil && m.windupUntil > now) {
        leapFrame = leapPct < 0.35 ? 0 : (leapPct < 0.72 ? 1 : 2);
      } else if (m.postSlamUntil && m.postSlamUntil > now) {
        leapFrame = 3;
      }
      return {
        id: m.id, kind: m.kind, lv: m.lv || room.wave, isFinalBoss: Boolean(m.isFinalBoss), isClone: Boolean(m.isClone),
        x: Math.round(m.x), y: Math.round(m.y),
        vx: Math.round(m.vx || 0), vy: Math.round(m.vy || 0),
        r: m.r, hp: Math.max(0, Math.round(m.hp)), maxHp: m.maxHp,
        facing: m.facing, hit: now < m.hitUntil,
        attacking: now < (m.atkAnimUntil || 0),
        actionRow: (m.actionRow !== undefined && m.actionRow !== null) ? m.actionRow : null,
        fireCone: (m.fireUntil && m.fireUntil > now) ? {
          x: Math.round(m.x), y: Math.round(m.y), ang: m.fireAng || 0, active: now >= (m.fireWarnUntil || 0),
        } : null,
        leapZ, leapFrame,
        aimLine: (m.aimUntil && m.aimUntil > now) ? { tx: Math.round(m.aimTx), ty: Math.round(m.aimTy) } : null,
        windup: (m.windupUntil && m.windupUntil > now) ? {
          x: Math.round(m.windupX),
          y: Math.round(m.windupY),
          r: m.windupR,
          pct: Math.max(0, Math.min(1, (now - m.windupStart) / Math.max(1, m.windupUntil - m.windupStart))),
        } : null,
      };
    }),
    projectiles: room.projectiles.map((pr) => ({
      id: pr.id, heroId: pr.heroId, kind: pr.kind, fromMonster: Boolean(pr.fromMonster),
      x: Math.round(pr.x), y: Math.round(pr.y), vx: Math.round(pr.vx), vy: Math.round(pr.vy), r: pr.r,
    })),
  };
}

function broadcastSindesRoom(room) {
  io.to(`sindes:room:${room.id}`).emit('sindes:state', getSindesRoomState(room));
}

function resolveSindesCircleObstacles(ent, room) {
  const zIdx = room ? (room.zoneIndex || 0) : 0;
  const curZ = SINDES_ZONES[zIdx] || SINDES_ZONES[0];
  ent.x = Math.max(curZ.x1 + ent.r, Math.min(curZ.x2 - ent.r, ent.x));
  ent.y = Math.max(curZ.y1 + ent.r, Math.min(curZ.y2 - ent.r, ent.y));
}

function advanceSindesToNextZone(room) {
  const nextWave = room.wave + 1;
  io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'zoneFade', heroId: 'alaric', x: 825, y: 550 });
  room.phase = 'playing';
  spawnSindesWave(room, nextWave);
  broadcastSindesRoom(room);
}

function separateSindesPair(a, b, pushA = 0.5, pushB = 0.5) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.hypot(dx, dy);
  const minD = a.r + b.r;
  if (d < minD) {
    const nx = d > 0.01 ? dx / d : 1;
    const ny = d > 0.01 ? dy / d : 0;
    const overlap = minD - d;
    a.x -= nx * overlap * pushA;
    a.y -= ny * overlap * pushA;
    b.x += nx * overlap * pushB;
    b.y += ny * overlap * pushB;
    return true;
  }
  return false;
}

function damageSindesMonster(room, m, dmg, killer, kx = 0, ky = 0, now = Date.now()) {
  if (!m || m.hp <= 0) return;
  const isCrit = Boolean(killer && killer.critChance > 0 && Math.random() < killer.critChance);
  const finalDmg = isCrit ? dmg * 1.8 : dmg;
  m.hp -= finalDmg;
  m.hitUntil = now + 180;
  m.kvx += kx;
  m.kvy += ky;
  if (killer) killer.totalDmg = (killer.totalDmg || 0) + Math.round(finalDmg);
  io.to(`sindes:room:${room.id}`).emit('sindes:vfx', {
    type: 'hit', heroId: killer?.heroId || 'kael', x: m.x, y: m.y, dmg: Math.round(finalDmg), crit: isCrit,
  });
  if (m.hp <= 0) {
    if (killer) {
      killer.kills += 1;
      if (killer.vampHeal > 0 && killer.alive) {
        killer.hp = Math.min(killer.maxHp, killer.hp + killer.vampHeal);
      }
    }
    grantSindesTeamExp(room, m.exp || 12);
    if (m.kind === 'boss9' && !m.isClone) {
      // Hạ gục Boss-9 chính -> toàn bộ phân thân biến mất ngay lập tức!
      for (const om of room.monsters) {
        if (om.kind === 'boss9' && om.isClone) om.hp = 0;
      }
    }
    if ((m.kind === 'boss' || (m.kind === 'boss9' && !m.isClone)) && !room.dyingBoss) {
      room.dyingBoss = { kind: m.kind, x: m.x, y: m.y, facing: m.facing || 1 };
      room.bossDyingUntil = now + 3000;
      io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'bossSlowmo', heroId: 'leon', x: m.x, y: m.y });
    }
    if (!room.drops) room.drops = [];
    if (m.kind === 'boss' || Math.random() < 0.18) {
      room.drops.push({
        id: nextSindesEntityId++,
        kind: m.kind === 'boss' ? 'boss_heal' : (Math.random() < 0.65 ? 'heal' : 'cdr'),
        x: m.x,
        y: m.y,
        ttl: now + 18000,
      });
    }
  }
}

async function finishSindesRoom(room, victory = false) {
  if (room.phase === 'gameover') return;
  room.phase = 'gameover';
  clearInterval(room.tickTimer);
  room.tickTimer = null;
  const wavesCleared = victory ? SINDES_MAX_FLOORS : Math.max(0, room.wave - 1);
  const results = [];
  let mvpName = null;
  let topDmg = -1;
  for (const p of room.players.values()) {
    const td = Math.round(p.totalDmg || 0);
    if (td > topDmg && p.heroId) { topDmg = td; mvpName = p.name; }
    const reward = Math.min(650, wavesCleared * 35 + Math.floor((p.kills || 0) * 2) + (victory ? 150 : 0));
    if (!p.id.startsWith('guest_')) {
      try {
        await pool.query(
          'INSERT INTO sindes_scores (telegram_id, player_name, wave, kills, total_dmg, hero_id) VALUES ($1, $2, $3, $4, $5, $6)',
          [p.id, p.name, Math.max(1, room.wave), p.kills || 0, td, p.heroId || 'kael']
        );
        if (reward > 0) {
          await ensureGameWallet(p.id);
          const upd = await pool.query(
            'UPDATE game_wallets SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP WHERE telegram_id = $1 RETURNING balance, matches_won AS "matchesWon"',
            [p.id, reward]
          );
          if (upd.rows.length) {
            io.to(`myplaylist:${p.id}`).emit('baucua:wallet', {
              telegramId: p.id,
              balance: Math.max(0, Number(upd.rows[0].balance) || 0),
              matchesWon: Number(upd.rows[0].matchesWon) || 0,
            });
          }
        }
      } catch (err) {
        console.error('❌ Sindes co-op reward/score error:', err);
      }
    }
    results.push({ id: p.id, name: p.name, heroId: p.heroId, kills: p.kills, totalDmg: td, reward });
  }
  io.to(`sindes:room:${room.id}`).emit('sindes:gameover', { wavesCleared, victory, mvpName, results });
  broadcastSindesRoom(room);
  broadcastSindesLobby();
  io.to('sindes:lobby').emit('sindes:leaderboard', { rows: await getSindesLeaderboard() });
}

function tickSindesRoom(room) {
  if (room.phase !== 'playing' && room.phase !== 'transition') return;
  const now = Date.now();
  const dt = 0.033;
  const activePlayers = Array.from(room.players.values()).filter((p) => p.heroId);
  const alivePlayers = activePlayers.filter((p) => p.alive);

  if (activePlayers.length > 0 && alivePlayers.length === 0) {
    finishSindesRoom(room);
    return;
  }

  // 1. Di chuyển người chơi (Lướt mượt với dashVx/dashVy + tính vận tốc thực sau va chạm tường)
  for (const p of alivePlayers) {
    const prevX = p.x;
    const prevY = p.y;
    if (now < p.dashUntil) {
      p.vx = p.dashVx || 0;
      p.vy = p.dashVy || 0;
    } else {
      const tvx = now < p.hitUntil ? 0 : p.inputX * p.speed;
      const tvy = now < p.hitUntil ? 0 : p.inputY * p.speed;
      p.vx = tvx;
      p.vy = tvy;
    }
    p.kvx *= 0.80;
    p.kvy *= 0.80;
    if (Math.abs(p.vx) > 8) p.facing = p.vx > 0 ? 1 : -1;
    p.x += (p.vx + p.kvx) * dt;
    p.y += (p.vy + p.kvy) * dt;
    resolveSindesCircleObstacles(p, room);
    p.vx = (p.x - prevX) / dt;
    p.vy = (p.y - prevY) / dt;
  }

  // 2. Va chạm cứng giữa người chơi - người chơi (không xuyên người)
  for (let i = 0; i < alivePlayers.length; i++) {
    for (let j = i + 1; j < alivePlayers.length; j++) {
      separateSindesPair(alivePlayers[i], alivePlayers[j], 0.5, 0.5);
    }
  }

  if (room.phase === 'transition') {
    const curZ = SINDES_ZONES[room.zoneIndex || 0] || SINDES_ZONES[0];
    const px = curZ.x2 - 90;
    const py = 590;
    if (now >= (room.transitionDeadline || 0) || alivePlayers.some((p) => Math.hypot(p.x - px, p.y - py) <= 74)) {
      advanceSindesToNextZone(room);
      return;
    }
    broadcastSindesRoom(room);
    return;
  }

  // Thả quái theo từng đợt (sub-waves) từ Cổng Quái ở cuối sàn bên phải
  if (room.subWaves && room.subWaves.length > 0 && (!room.spawnQueue || room.spawnQueue.length === 0) && room.monsters.length <= 2) {
    room.spawnQueue = room.subWaves.shift();
    room.nextSpawnAt = now + 450;
  }
  if (room.spawnQueue && room.spawnQueue.length > 0 && now >= (room.waveGraceUntil || 0) && now >= (room.nextSpawnAt || 0)) {
    const nextM = room.spawnQueue.shift();
    room.monsters.push(nextM);
    room.nextSpawnAt = now + 260;
    io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'gateOpen', heroId: 'alaric', x: nextM.x, y: nextM.y });
  }

  // 3. Quái di chuyển & tấn công (có nạp chiêu windup + vòng đỏ báo trước, không còn chạm là mất máu!)
  for (const m of room.monsters) {
    let target = null;
    let minD = Infinity;
    for (const p of alivePlayers) {
      const d = Math.hypot(p.x - m.x, p.y - m.y);
      if (d < minD) { minD = d; target = p; }
    }
    m.kvx *= 0.78;
    m.kvy *= 0.78;
    m.vx = 0;
    m.vy = 0;

    // Boss-9 đang gầm (dãy 4, không sát thương)
    if (m.roarUntil && m.roarUntil > 0) {
      if (now >= m.roarUntil) {
        m.roarUntil = 0;
        m.actionRow = null;
        m.atkCdUntil = now + 750;
      }
      resolveSindesCircleObstacles(m, room);
      continue;
    }

    // Boss-9 đang phun lửa hình nón 3 giây (dãy 3)
    if (m.fireUntil && m.fireUntil > 0) {
      if (now >= m.fireUntil) {
        m.fireUntil = 0;
        m.actionRow = null;
        m.fireCdUntil = now + 5200;
        m.atkCdUntil = now + 900;
      } else if (now >= (m.fireWarnUntil || 0) && now >= (m.fireTickAt || 0)) {
        m.fireTickAt = now + 400;
        for (const p of alivePlayers) {
          const pd = Math.hypot(p.x - m.x, p.y - m.y);
          if (pd <= 290 + p.r) {
            const mang = Math.atan2(p.y - m.y, p.x - m.x);
            let diff = mang - (m.fireAng || 0);
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            if (Math.abs(diff) <= 0.58) {
              if (now < p.dashUntil) continue;
              if (now >= p.shieldUntil) {
                p.hp -= Math.round(m.dmg * 0.55);
                p.hitUntil = now + 260;
                io.to(`sindes:room:${room.id}`).emit('sindes:vfx', {
                  type: 'playerHurt', heroId: p.heroId, hurtKind: 'magic', x: p.x, y: p.y,
                });
                if (p.hp <= 0) { p.hp = 0; p.alive = false; }
              }
            }
          }
        }
      }
      resolveSindesCircleObstacles(m, room);
      continue;
    }

    // Nếu đang trong giai đoạn nạp đòn (windup) -> đứng lại (hoặc Boss bay parabol) báo trước rồi tung đòn!
    if (m.windupUntil && m.windupUntil > 0) {
      if (m.isJumpSlam && now < m.windupUntil) {
        const pct = Math.max(0, Math.min(1, (now - m.windupStart) / Math.max(1, m.windupUntil - m.windupStart)));
        const airPct = pct > 0.32 ? (pct - 0.32) / 0.68 : 0;
        const moveT = airPct * airPct * (3 - 2 * airPct);
        m.x = m.leapStartX + (m.windupX - m.leapStartX) * moveT;
        m.y = m.leapStartY + (m.windupY - m.leapStartY) * moveT;
        resolveSindesCircleObstacles(m, room);
        continue;
      }
      if (now >= m.windupUntil) {
        const wx = m.windupX;
        const wy = m.windupY;
        const wr = m.windupR || 46;
        const wasJump = Boolean(m.isJumpSlam);
        m.windupUntil = 0;
        m.isJumpSlam = false;
        if (wasJump) {
          m.x = wx;
          m.y = wy;
          m.postSlamUntil = now + 240;
          m.jumpCdUntil = now + (m.kind === 'boss9' ? 2800 : (m.isFinalBoss ? 3000 : 3800));
          m.atkCdUntil = now + (m.kind === 'boss9' ? 620 : 950);
          m.actionRow = null;
        } else {
          m.atkCdUntil = now + (m.kind === 'boss9' ? 580 : (m.kind === 'boss' ? 920 : 680));
          m.actionRow = null;
          if (m.kind === 'melee' || m.kind === 'lizard_spear' || m.kind === 'water_spirit') {
            const lunge = m.kind === 'water_spirit' ? 410 : (m.kind === 'lizard_spear' ? 390 : 340);
            m.kvx += (m.windupDx ?? m.facing) * lunge;
            m.kvy += (m.windupDy ?? 0) * lunge;
          }
        }
        const vfxType = m.kind === 'bomber'
          ? 'explode'
          : (wasJump
            ? (m.kind === 'boss9' ? 'boss9Slam' : 'bossSlam')
            : (m.kind === 'boss9' ? 'boss9Tentacle'
              : (m.kind === 'boss' ? 'bossCleave'
                : (m.kind === 'lizard_spear' ? 'lizardThrust'
                  : (m.kind === 'water_spirit' ? 'waterClaw' : 'monsterAtk')))));
        io.to(`sindes:room:${room.id}`).emit('sindes:vfx', {
          type: vfxType,
          heroId: 'kael', x: wx, y: wy, dx: m.windupDx ?? m.facing, dy: m.windupDy ?? 0,
        });
        const hitDmg = wasJump ? Math.round(m.dmg * 1.25) : m.dmg;
        for (const p of alivePlayers) {
          const pd = Math.hypot(p.x - wx, p.y - wy);
          if (pd <= wr + p.r) {
            if (now < p.dashUntil) continue; // Né được bằng i-frame khi Lướt!
            if (now >= p.shieldUntil) {
              p.hp -= hitDmg;
              p.hitUntil = now + 360;
              const nx = (p.x - wx) / (pd || 1);
              const ny = (p.y - wy) / (pd || 1);
              p.kvx += nx * (wasJump ? 360 : (m.kind === 'boss' ? 280 : 220));
              p.kvy += ny * (wasJump ? 360 : (m.kind === 'boss' ? 280 : 220));
              io.to(`sindes:room:${room.id}`).emit('sindes:vfx', {
                type: 'playerHurt', heroId: p.heroId,
                hurtKind: (m.kind === 'bomber' || wasJump) ? 'explode' : 'melee',
                x: p.x, y: p.y,
              });
              if (p.hp <= 0) { p.hp = 0; p.alive = false; }
            } else {
              io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'block', heroId: p.heroId, x: p.x, y: p.y });
            }
          }
        }
        if (m.kind === 'bomber') { m.hp = 0; continue; }
      }
      m.x += m.kvx * dt;
      m.y += m.kvy * dt;
      resolveSindesCircleObstacles(m, room);
      continue;
    }

    // Quái đánh xa đang ngắm bắn 0.35s
    if (m.aimUntil && m.aimUntil > 0) {
      if (now >= m.aimUntil) {
        m.aimUntil = 0;
        m.atkCdUntil = now + 1180;
        m.atkAnimUntil = now + 300;
        const adx = m.aimTx - m.x;
        const ady = m.aimTy - m.y;
        const ad = Math.hypot(adx, ady) || 1;
        room.projectiles.push({
          id: nextSindesEntityId++, fromMonster: true,
          heroId: m.kind === 'water_mage' ? 'lyra' : 'alaric',
          kind: m.kind === 'water_mage' ? 'water_vortex' : 'orb',
          x: m.x, y: m.y, vx: (adx / ad) * 400, vy: (ady / ad) * 400, r: m.kind === 'water_mage' ? 13 : 9, dmg: m.dmg, ttl: now + 2200,
        });
      }
      m.x += m.kvx * dt;
      m.y += m.kvy * dt;
      resolveSindesCircleObstacles(m, room);
      continue;
    }

    if (m.kind === 'boss9' && !m.isClone && !m.hasSplit && m.hp > 0 && m.hp <= m.maxHp * 0.30) {
      m.hasSplit = true;
      io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'boss9Roar', heroId: 'leon', x: m.x, y: m.y });
      const cloneHp = Math.max(120, Math.round(m.maxHp * 0.20));
      for (let k = 0; k < 2; k++) {
        const ang = k === 0 ? -Math.PI * 0.45 : Math.PI * 0.45;
        room.monsters.push({
          id: nextSindesEntityId++, kind: 'boss9', lv: m.lv, isClone: true, hasSplit: true, exp: 35,
          x: m.x + Math.cos(ang) * 70, y: m.y + Math.sin(ang) * 70,
          vx: 0, vy: 0, kvx: 0, kvy: 0, r: 34,
          hp: cloneHp, maxHp: cloneHp, speed: 155, dmg: Math.round(m.dmg * 0.72),
          atkCdUntil: now + 500, hitUntil: 0, facing: m.facing,
        });
      }
    }

    if (m.kind === 'boss' && !m.summonedMinions && m.hp <= m.maxHp * 0.5) {
      m.summonedMinions = true;
      io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'bossSlam', heroId: 'alaric', x: m.x, y: m.y, dx: 1, dy: 0 });
      const mCount = m.isFinalBoss ? 3 : 2;
      for (let k = 0; k < mCount; k++) {
        const ang = (Math.PI * 2 * k) / mCount;
        room.monsters.push({
          id: nextSindesEntityId++, kind: 'melee', lv: room.wave, exp: 10 + room.wave * 2,
          x: m.x + Math.cos(ang) * 52, y: m.y + Math.sin(ang) * 52,
          vx: 0, vy: 0, kvx: 0, kvy: 0, r: 18,
          hp: Math.round(45 + room.wave * 12), maxHp: Math.round(45 + room.wave * 12),
          speed: 145 + Math.min(70, room.wave * 5), dmg: 10 + room.wave * 2,
          atkCdUntil: 0, hitUntil: 0, facing: 1,
        });
      }
    }

    if (target) {
      const dx = target.x - m.x;
      const dy = target.y - m.y;
      const d = Math.hypot(dx, dy) || 1;
      m.facing = dx >= 0 ? 1 : -1;
      const keepDist = (m.kind === 'ranger' || m.kind === 'water_mage') ? 235 : (m.r + target.r + 6);
      if ((m.kind === 'ranger' || m.kind === 'water_mage') && d < 140) {
        // Quái đánh xa lùi lại giữ khoảng cách nếu bị áp sát
        m.vx = -(dx / d) * m.speed * 0.72;
        m.vy = -(dy / d) * m.speed * 0.72;
        m.x += (m.vx + m.kvx) * dt;
        m.y += (m.vy + m.kvy) * dt;
      } else if (d > keepDist) {
        m.vx = (dx / d) * m.speed;
        m.vy = (dy / d) * m.speed;
        m.x += (m.vx + m.kvx) * dt;
        m.y += (m.vy + m.kvy) * dt;
      } else {
        m.x += m.kvx * dt;
        m.y += m.kvy * dt;
      }
      if ((m.kind === 'ranger' || m.kind === 'water_mage') && d < 380 && now >= m.atkCdUntil) {
        m.aimUntil = now + 400;
        m.aimTx = target.x;
        m.aimTy = target.y;
        m.atkAnimUntil = now + 420;
      } else if (m.kind === 'boss9' && now >= (m.roarCdUntil || 0) && Math.random() < 0.05) {
        m.roarCdUntil = now + 7500;
        m.roarUntil = now + 750;
        m.actionRow = 3;
        m.atkAnimUntil = now + 750;
        io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'boss9Roar', heroId: 'leon', x: m.x, y: m.y });
      } else if (m.kind === 'boss9' && d <= 300 && now >= (m.fireCdUntil || 0) && now >= m.atkCdUntil) {
        m.fireAng = Math.atan2(dy, dx);
        m.fireWarnUntil = now + 450;
        m.fireUntil = now + 3450;
        m.fireTickAt = m.fireWarnUntil;
        m.actionRow = 2;
        m.atkAnimUntil = now + 3450;
      } else if (m.kind === 'boss9' && d >= 135 && d <= 490 && now >= (m.jumpCdUntil || 0)) {
        m.isJumpSlam = true;
        m.actionRow = 1;
        m.leapStartX = m.x;
        m.leapStartY = m.y;
        m.windupStart = now;
        m.windupUntil = now + 780;
        m.windupX = target.x + (target.vx || 0) * 0.16;
        m.windupY = target.y + (target.vy || 0) * 0.16;
        m.windupR = 145;
        m.atkAnimUntil = now + 1040;
      } else if (m.kind === 'boss9' && d <= m.r + target.r + 85 && now >= m.atkCdUntil) {
        m.isJumpSlam = false;
        m.actionRow = 0;
        m.windupStart = now;
        m.windupUntil = now + 320;
        m.windupX = m.x + (dx / d) * 76;
        m.windupY = m.y + (dy / d) * 76;
        m.windupR = 92;
        m.windupDx = dx / d;
        m.windupDy = dy / d;
        m.atkAnimUntil = now + 440;
      } else if (m.kind === 'boss' && d >= 130 && d <= 460 && now >= (m.jumpCdUntil || 0)) {
        m.isJumpSlam = true;
        m.leapStartX = m.x;
        m.leapStartY = m.y;
        m.windupStart = now;
        m.windupUntil = now + 820;
        m.windupX = target.x + (target.vx || 0) * 0.18;
        m.windupY = target.y + (target.vy || 0) * 0.18;
        m.windupR = 128;
        m.atkAnimUntil = now + 1080;
      } else if (m.kind === 'boss' && d <= m.r + target.r + 72 && now >= m.atkCdUntil) {
        m.isJumpSlam = false;
        m.windupStart = now;
        m.windupUntil = now + 360;
        m.windupX = m.x + (dx / d) * 62;
        m.windupY = m.y + (dy / d) * 62;
        m.windupR = 86;
        m.windupDx = dx / d;
        m.windupDy = dy / d;
        m.atkAnimUntil = now + 480;
      } else if (m.kind === 'bomber' && d <= m.r + target.r + 36 && now >= m.atkCdUntil) {
        m.windupStart = now;
        m.windupUntil = now + 550;
        m.windupX = m.x;
        m.windupY = m.y;
        m.windupR = 78;
        m.atkAnimUntil = now + 560;
      } else if ((m.kind === 'melee' || m.kind === 'lizard_spear' || m.kind === 'water_spirit') && d <= m.r + target.r + 34 && now >= m.atkCdUntil) {
        m.windupStart = now;
        m.windupUntil = now + 400;
        m.windupX = m.x + (dx / d) * (m.r + 24);
        m.windupY = m.y + (dy / d) * (m.r + 24);
        m.windupR = 50;
        m.windupDx = dx / d;
        m.windupDy = dy / d;
        m.atkAnimUntil = now + 520;
      }
    }
    resolveSindesCircleObstacles(m, room);
  }

  // 4. Va chạm cứng Quái - Quái và Quái - Người chơi (không xuyên người nhau)
  for (let i = 0; i < room.monsters.length; i++) {
    for (let j = i + 1; j < room.monsters.length; j++) {
      separateSindesPair(room.monsters[i], room.monsters[j], 0.5, 0.5);
    }
    for (const p of alivePlayers) {
      separateSindesPair(p, room.monsters[i], 0.55, 0.45);
    }
  }

  // 5. Đạn bay
  const curZone = SINDES_ZONES[room.zoneIndex || 0] || SINDES_ZONES[0];
  for (let i = room.projectiles.length - 1; i >= 0; i--) {
    const pr = room.projectiles[i];
    if (now >= pr.ttl) { room.projectiles.splice(i, 1); continue; }
    pr.x += pr.vx * dt;
    pr.y += pr.vy * dt;
    let hitWall = pr.x < curZone.x1 || pr.x > curZone.x2 || pr.y < curZone.y1 || pr.y > curZone.y2;
    if (!hitWall) {
      for (const pil of SINDES_ALL_PILLARS) {
        if (Math.hypot(pr.x - pil.x, pr.y - pil.y) < pil.r + pr.r) { hitWall = true; break; }
      }
    }
    if (hitWall && !pr.pierce) { room.projectiles.splice(i, 1); continue; }

    if (pr.fromMonster) {
      let hitP = false;
      for (const p of alivePlayers) {
        if (Math.hypot(p.x - pr.x, p.y - pr.y) < p.r + pr.r) {
          if (now >= p.shieldUntil) {
            p.hp -= pr.dmg;
            p.hitUntil = now + 380;
            const d = Math.hypot(pr.vx, pr.vy) || 1;
            p.kvx += (pr.vx / d) * 200;
            p.kvy += (pr.vy / d) * 200;
            io.to(`sindes:room:${room.id}`).emit('sindes:vfx', {
              type: 'playerHurt', heroId: p.heroId, hurtKind: 'magic', x: p.x, y: p.y,
            });
            if (p.hp <= 0) { p.hp = 0; p.alive = false; }
          } else {
            io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'block', heroId: p.heroId, x: p.x, y: p.y });
          }
          hitP = true;
          break;
        }
      }
      if (hitP) room.projectiles.splice(i, 1);
    } else {
      const owner = room.players.get(pr.ownerId);
      let hitM = false;
      for (const m of room.monsters) {
        if (pr.hitSet && pr.hitSet.has(m.id)) continue;
        if (Math.hypot(m.x - pr.x, m.y - pr.y) < m.r + pr.r) {
          const d = Math.hypot(pr.vx, pr.vy) || 1;
          damageSindesMonster(room, m, pr.dmg, owner, (pr.vx / d) * 140, (pr.vy / d) * 140, now);
          if (pr.chargedSplash) {
            io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'explode', heroId: pr.heroId, x: m.x, y: m.y });
            for (const om of room.monsters) {
              if (om.id === m.id) continue;
              const sd = Math.hypot(om.x - m.x, om.y - m.y);
              if (sd <= 115 + om.r) {
                const snx = (om.x - m.x) / (sd || 1);
                const sny = (om.y - m.y) / (sd || 1);
                damageSindesMonster(room, om, pr.dmg * 0.72, owner, snx * 240, sny * 240, now);
              }
            }
          }
          if (pr.hitSet) pr.hitSet.add(m.id);
          if (!pr.pierce) { hitM = true; break; }
        }
      }
      if (hitM) room.projectiles.splice(i, 1);
    }
  }

  // 6. Nhặt vật phẩm rơi (Heal / Giảm hồi chiêu) & Hồi sinh đồng đội
  if (room.drops && room.drops.length > 0) {
    for (let i = room.drops.length - 1; i >= 0; i--) {
      const dr = room.drops[i];
      if (now >= dr.ttl) { room.drops.splice(i, 1); continue; }
      for (const p of alivePlayers) {
        if (Math.hypot(p.x - dr.x, p.y - dr.y) <= p.r + 22) {
          if (dr.kind === 'heal' || dr.kind === 'boss_heal') {
            const healAmt = dr.kind === 'boss_heal' ? 55 : 22;
            p.hp = Math.min(p.maxHp, p.hp + healAmt);
          } else if (dr.kind === 'cdr') {
            p.sk1CdUntil = Math.max(now, p.sk1CdUntil - 3000);
            p.ultCdUntil = Math.max(now, p.ultCdUntil - 3000);
            p.shieldCdUntil = Math.max(now, p.shieldCdUntil - 3000);
            p.dashCdUntil = Math.max(now, p.dashCdUntil - 3000);
          }
          io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'pickup', heroId: p.heroId, x: dr.x, y: dr.y, kind: dr.kind });
          room.drops.splice(i, 1);
          break;
        }
      }
    }
  }

  for (const dp of activePlayers) {
    if (dp.alive) { dp.reviveProgress = 0; continue; }
    const helper = alivePlayers.find((ap) => Math.hypot(ap.x - dp.x, ap.y - dp.y) <= 65);
    if (helper) {
      dp.reviveProgress = Math.min(1, (dp.reviveProgress || 0) + dt / 2.0);
      if (dp.reviveProgress >= 1) {
        dp.alive = true;
        dp.hp = Math.round(dp.maxHp * 0.5);
        dp.reviveProgress = 0;
        dp.hitUntil = now + 800;
        io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'revive', heroId: dp.heroId, x: dp.x, y: dp.y });
      }
    } else {
      dp.reviveProgress = Math.max(0, (dp.reviveProgress || 0) - dt * 0.6);
    }
  }

  room.monsters = room.monsters.filter((m) => m.hp > 0);
  const noPendingMobs = (!room.spawnQueue || room.spawnQueue.length === 0) && (!room.subWaves || room.subWaves.length === 0);
  if (room.monsters.length === 0 && noPendingMobs && room.phase === 'playing') {
    if (room.bossDyingUntil && now < room.bossDyingUntil) {
      broadcastSindesRoom(room);
      return;
    }
    room.dyingBoss = null;
    room.bossDyingUntil = 0;
    if (room.wave >= SINDES_MAX_FLOORS) {
      finishSindesRoom(room, true);
      return;
    }
    room.phase = 'boon';
    for (const p of room.players.values()) {
      p.boonPicked = false;
      p.inputX = 0; p.inputY = 0;
      p.vx = 0; p.vy = 0;
    }
    const choices = [...SINDES_BOONS].sort(() => Math.random() - 0.5).slice(0, 3);
    io.to(`sindes:room:${room.id}`).emit('sindes:boonPrompt', { wave: room.wave, choices });
    clearTimeout(room.boonTimer);
    room.boonTimer = setTimeout(() => {
      if (room.phase === 'boon') {
        const cz = SINDES_ZONES[room.zoneIndex || 0] || SINDES_ZONES[0];
        room.phase = 'transition';
        room.transitionDeadline = Date.now() + 6000;
        io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'gateOpen', heroId: 'alaric', x: cz.x2 - 90, y: 590 });
        broadcastSindesRoom(room);
      }
    }, 12000);
  }

  broadcastSindesRoom(room);
}

function removeUserFromSindes(tid) {
  const id = String(tid || '');
  const room = findSindesRoomByUser(id);
  if (!room) return;
  room.players.delete(id);
  if (room.players.size === 0) {
    clearInterval(room.tickTimer);
    clearTimeout(room.boonTimer);
    sindesRooms.delete(room.id);
  } else {
    if (room.hostId === id) {
      const next = Array.from(room.players.values())[0];
      room.hostId = next.id;
      room.hostName = next.name;
    }
    broadcastSindesRoom(room);
  }
  broadcastSindesLobby();
}


// ==================== PET RACE PHASE 4 (ĐUA PET CỘNG ĐỒNG) ====================
const PETRACE_BET_DURATION_MS = 20 * 1000;
const PETRACE_TICK_MS = 250;
const PETRACE_FINISH_HOLD_MS = 7000;
const PETRACE_OWNER_BONUS_RATE = 0.1; // +10% nếu đang sở hữu & trang bị đúng Pet về Nhất
const PETRACE_ALLOWED_CHIPS = new Set([50, 100, 200, 500]);

function getPetRacePayoutMultiplier(racerCount) {
  const n = Math.max(2, Number(racerCount) || 2);
  if (n === 2) return 1.8;
  if (n === 3) return 2.6;
  if (n === 4) return 3.5;
  return Number((n * 0.875).toFixed(1));
}

let petRaceEnabledPetIds = PET_CATALOG.map((p) => p.id);

function buildPetRaceRacersList() {
  const activePets = petRaceEnabledPetIds
    .map((id) => PET_CATALOG_MAP.get(id))
    .filter(Boolean);
  const list = activePets.length >= 2 ? activePets : PET_CATALOG;
  return list.map((p) => ({
    petId: p.id,
    name: p.name,
    spriteUrl: p.spriteUrl,
    spriteRows: p.spriteRows || 6,
    progress: 0,
    effect: null, // 'boost' | 'slip' | 'fire' | null
    effectTicks: 0,
    finishRank: null,
  }));
}

let petRaceMutationQueue = Promise.resolve();
function enqueuePetRaceMutation(task) {
  const run = petRaceMutationQueue.then(task, task);
  petRaceMutationQueue = run.catch(() => {});
  return run;
}

const petRaceRoom = {
  phase: 'betting', // betting | racing | finished
  raceNumber: 1,
  phaseEndsAt: null,
  timer: null,
  tickInterval: null,
  racers: buildPetRaceRacersList(),
  bets: new Map(), // telegramId -> { name, pets: { [petId]: amount } }
  winnerPetId: null,
  history: [], // [{ raceNumber, winnerPetId, winnerName }]
  lastPayouts: [], // [{ telegramId, name, payout, bonus }]
};

function clearPetRaceTimers() {
  if (petRaceRoom.timer) {
    clearTimeout(petRaceRoom.timer);
    petRaceRoom.timer = null;
  }
  if (petRaceRoom.tickInterval) {
    clearInterval(petRaceRoom.tickInterval);
    petRaceRoom.tickInterval = null;
  }
  petRaceRoom.phaseEndsAt = null;
}

function getPetRaceTotals() {
  const totals = {};
  for (const r of petRaceRoom.racers) totals[r.petId] = 0;
  for (const entry of petRaceRoom.bets.values()) {
    for (const [petId, amt] of Object.entries(entry.pets || {})) {
      if (petId in totals) totals[petId] += Number(amt) || 0;
    }
  }
  return totals;
}

function buildPetRaceStatePayload(forTelegramId = null) {
  const myBets = forTelegramId && petRaceRoom.bets.has(forTelegramId)
    ? { ...petRaceRoom.bets.get(forTelegramId).pets }
    : {};
  const bettors = [];
  for (const [telegramId, entry] of petRaceRoom.bets.entries()) {
    const petsObj = entry.pets || {};
    const totalBet = Object.values(petsObj).reduce((s, v) => s + (Number(v) || 0), 0);
    if (totalBet <= 0) continue;
    bettors.push({
      telegramId,
      name: entry.name || 'Người chơi',
      totalBet,
      pets: { ...petsObj },
    });
  }
  bettors.sort((a, b) => b.totalBet - a.totalBet);
  return {
    phase: petRaceRoom.phase,
    raceNumber: petRaceRoom.raceNumber,
    phaseEndsAt: petRaceRoom.phaseEndsAt,
    serverNow: Date.now(),
    racers: petRaceRoom.racers.map((r) => ({ ...r })),
    payoutMultiplier: getPetRacePayoutMultiplier(petRaceRoom.racers.length),
    enabledPetIds: [...petRaceEnabledPetIds],
    catalog: PET_CATALOG.map((p) => ({ id: p.id, name: p.name, spriteUrl: p.spriteUrl })),
    poolTotals: getPetRaceTotals(),
    bettorCount: bettors.length,
    bettors,
    winnerPetId: petRaceRoom.winnerPetId,
    history: [...petRaceRoom.history],
    lastPayouts: [...petRaceRoom.lastPayouts],
    myBets,
  };
}

function broadcastPetRaceState() {
  io.to(COMMUNITY_CHAT_ROOM).emit('petrace:state', buildPetRaceStatePayload(null));
  for (const telegramId of petRaceRoom.bets.keys()) {
    io.to(`myplaylist:${telegramId}`).emit('petrace:myBets', {
      pets: { ...petRaceRoom.bets.get(telegramId).pets }
    });
  }
}

function resetPetRaceToBetting() {
  clearPetRaceTimers();
  petRaceRoom.phase = 'betting';
  petRaceRoom.winnerPetId = null;
  petRaceRoom.lastPayouts = [];
  petRaceRoom.bets.clear();
  petRaceRoom.racers = buildPetRaceRacersList();
  broadcastPetRaceState();
}

function startPetRaceCountdownIfNeeded() {
  if (petRaceRoom.phase !== 'betting' || petRaceRoom.timer) return;
  petRaceRoom.phaseEndsAt = Date.now() + PETRACE_BET_DURATION_MS;
  petRaceRoom.timer = setTimeout(() => {
    petRaceRoom.timer = null;
    enqueuePetRaceMutation(() => beginPetRaceRun()).catch(err => console.error('❌ PetRace start error:', err));
  }, PETRACE_BET_DURATION_MS);
}

async function beginPetRaceRun() {
  if (petRaceRoom.phase !== 'betting') return;
  clearPetRaceTimers();
  petRaceRoom.phase = 'racing';
  petRaceRoom.winnerPetId = null;
  petRaceRoom.lastPayouts = [];
  for (const r of petRaceRoom.racers) {
    r.progress = 0;
    r.effect = null;
    r.effectTicks = 0;
    r.finishRank = null;
  }
  broadcastPetRaceState();

  petRaceRoom.tickInterval = setInterval(() => {
    enqueuePetRaceMutation(() => stepPetRaceTick()).catch(err => console.error('❌ PetRace tick error:', err));
  }, PETRACE_TICK_MS);
}

async function stepPetRaceTick() {
  if (petRaceRoom.phase !== 'racing') return;

  let winner = null;
  for (const r of petRaceRoom.racers) {
    if (r.effectTicks > 0) {
      r.effectTicks -= 1;
      if (r.effectTicks === 0) r.effect = null;
    }

    let step = 1.6 + crypto.randomInt(0, 24) / 10; // 1.6% -> 3.9%
    const roll = crypto.randomInt(0, 100);
    if (roll < 7) {
      r.effect = 'boost';
      r.effectTicks = 3;
      step += 3.2;
    } else if (roll < 12) {
      r.effect = 'slip';
      r.effectTicks = 3;
      step = Math.max(-1.2, step - 3.6);
    } else if (roll < 16 && r.progress >= 45) {
      r.effect = 'fire';
      r.effectTicks = 3;
      step += 4.5;
    }

    r.progress = Math.max(0, Math.min(100, Number((r.progress + step).toFixed(1))));
    if (r.progress >= 100 && (!winner || r.progress > winner.progress)) {
      winner = r;
    }
  }

  if (winner) {
    await finishPetRace(winner);
    return;
  }

  // Phát payload nhẹ chỉ chứa tiến độ đường đua thay vì toàn bộ catalog/bettors mỗi 250ms
  io.to(COMMUNITY_CHAT_ROOM).emit('petrace:tick', {
    phase: petRaceRoom.phase,
    raceNumber: petRaceRoom.raceNumber,
    serverNow: Date.now(),
    racers: petRaceRoom.racers.map((r) => ({ ...r })),
  });
}

async function finishPetRace(winnerRacer) {
  clearPetRaceTimers();
  petRaceRoom.phase = 'finished';
  petRaceRoom.winnerPetId = winnerRacer.petId;

  const sorted = [...petRaceRoom.racers].sort((a, b) => b.progress - a.progress);
  sorted.forEach((r, idx) => { r.finishRank = idx + 1; });

  petRaceRoom.history.unshift({
    raceNumber: petRaceRoom.raceNumber,
    winnerPetId: winnerRacer.petId,
    winnerName: winnerRacer.name,
  });
  if (petRaceRoom.history.length > 6) petRaceRoom.history.length = 6;

  // Kiểm tra ai đang sở hữu & trang bị đúng Pet về Nhất để cộng bonus +10%
  const bettorIds = Array.from(petRaceRoom.bets.keys());
  const equippedSet = new Set();
  if (bettorIds.length > 0) {
    const eqRes = await pool.query(`
      SELECT telegram_id AS "telegramId"
      FROM user_pets
      WHERE telegram_id = ANY($1::text[]) AND pet_id = $2 AND is_equipped = TRUE
    `, [bettorIds, winnerRacer.petId]);
    for (const row of eqRes.rows) equippedSet.add(String(row.telegramId));
  }

  const payoutMultiplier = getPetRacePayoutMultiplier(petRaceRoom.racers.length);
  const pendingCredits = [];
  for (const [telegramId, entry] of petRaceRoom.bets.entries()) {
    const winStake = Number(entry.pets?.[winnerRacer.petId] || 0);
    if (winStake <= 0) continue;
    const basePayout = Math.floor(winStake * payoutMultiplier);
    const hasBonus = equippedSet.has(telegramId);
    const bonus = hasBonus ? Math.floor(basePayout * PETRACE_OWNER_BONUS_RATE) : 0;
    const totalPayout = basePayout + bonus;
    pendingCredits.push({
      telegramId,
      name: entry.name,
      winStake,
      bonus,
      totalPayout,
    });
  }

  const payouts = [];
  const walletEvents = [];
  if (pendingCredits.length > 0) {
    pendingCredits.sort((a, b) => a.telegramId.localeCompare(b.telegramId));
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const orderedIds = pendingCredits.map((c) => c.telegramId);
      for (const id of orderedIds) {
        await ensureGameWallet(id, client);
      }
      await client.query(`
        SELECT telegram_id
        FROM game_wallets
        WHERE telegram_id = ANY($1::text[])
        ORDER BY telegram_id ASC
        FOR UPDATE
      `, [orderedIds]);

      for (const item of pendingCredits) {
        const creditRes = await client.query(`
          UPDATE game_wallets
          SET balance = balance + $2, total_won = total_won + $3, updated_at = CURRENT_TIMESTAMP
          WHERE telegram_id = $1
          RETURNING balance, matches_won AS "matchesWon"
        `, [item.telegramId, item.totalPayout, Math.max(0, item.totalPayout - item.winStake)]);

        const newBal = Math.max(0, Number(creditRes.rows[0]?.balance) || 0);
        const matchesWon = Number(creditRes.rows[0]?.matchesWon) || 0;
        walletEvents.push({ ...item, newBal, matchesWon });
        payouts.push({ telegramId: item.telegramId, name: item.name, payout: item.totalPayout, bonus: item.bonus });
      }
      await client.query('COMMIT');
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw error;
    } finally {
      client.release();
    }

    for (const ev of walletEvents) {
      io.to(`myplaylist:${ev.telegramId}`).emit('baucua:wallet', {
        telegramId: ev.telegramId,
        balance: ev.newBal,
        matchesWon: ev.matchesWon
      });
      io.to(`myplaylist:${ev.telegramId}`).emit('baucua:toast', {
        type: 'success',
        message: ev.bonus > 0
          ? `🏆 ${winnerRacer.name} về Nhất! Nhận +${formatCoinVi(ev.totalPayout)} Xu (gồm +${formatCoinVi(ev.bonus)} Xu thưởng chủ Pet)!`
          : `🏆 ${winnerRacer.name} về Nhất! Bạn nhận được +${formatCoinVi(ev.totalPayout)} Xu!`
      });
    }
  }

  petRaceRoom.lastPayouts = payouts;
  broadcastPetRaceState();

  petRaceRoom.timer = setTimeout(() => {
    petRaceRoom.timer = null;
    enqueuePetRaceMutation(async () => {
      petRaceRoom.raceNumber += 1;
      resetPetRaceToBetting();
    }).catch(() => {});
  }, PETRACE_FINISH_HOLD_MS);
}

async function handlePetRacePlaceBet(socket, payload = {}) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId) return;
  if (!bauCuaGameEnabled) {
    socket.emit('baucua:error', { message: '🔒 Game hiện đang tạm khóa bởi Owner.' });
    return;
  }
  if (petRaceRoom.phase !== 'betting') {
    socket.emit('baucua:error', { message: 'Đang đua rồi, vui lòng chờ lượt sau!' });
    return;
  }

  const petId = String(payload.petId || '').trim();
  const amount = Number.parseInt(payload.amount, 10);
  const isActiveRacer = petRaceRoom.racers.some((r) => r.petId === petId);
  if (!isActiveRacer || !PETRACE_ALLOWED_CHIPS.has(amount)) {
    socket.emit('baucua:error', { message: 'Lựa chọn Pet hoặc mức chip không hợp lệ.' });
    return;
  }

  await ensureGameWallet(telegramId);
  const debit = await pool.query(`
    UPDATE game_wallets
    SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
    WHERE telegram_id = $1 AND balance >= $2
    RETURNING balance, matches_won AS "matchesWon"
  `, [telegramId, amount]);

  if (debit.rowCount === 0) {
    socket.emit('baucua:error', { message: `Không đủ ${formatCoinVi(amount)} Xu để đặt cược!` });
    return;
  }

  const newBal = Math.max(0, Number(debit.rows[0]?.balance) || 0);
  io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
    telegramId,
    balance: newBal,
    matchesWon: Number(debit.rows[0]?.matchesWon) || 0
  });

  if (!petRaceRoom.bets.has(telegramId)) {
    const name = onlineUsers.get(telegramId)?.name || 'Người chơi';
    petRaceRoom.bets.set(telegramId, { name, pets: {} });
  }
  const entry = petRaceRoom.bets.get(telegramId);
  entry.pets[petId] = (Number(entry.pets[petId]) || 0) + amount;

  startPetRaceCountdownIfNeeded();
  broadcastPetRaceState();
}

async function handlePetRaceClearBets(socket) {
  const telegramId = String(socket.telegramId || '');
  if (!telegramId || petRaceRoom.phase !== 'betting') return;
  const entry = petRaceRoom.bets.get(telegramId);
  if (!entry) return;
  const refund = Object.values(entry.pets || {}).reduce((s, v) => s + (Number(v) || 0), 0);
  petRaceRoom.bets.delete(telegramId);

  if (refund > 0) {
    const credit = await pool.query(`
      UPDATE game_wallets
      SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1
      RETURNING balance, matches_won AS "matchesWon"
    `, [telegramId, refund]);
    io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
      telegramId,
      balance: Math.max(0, Number(credit.rows[0]?.balance) || 0),
      matchesWon: Number(credit.rows[0]?.matchesWon) || 0
    });
  }

  io.to(`myplaylist:${telegramId}`).emit('petrace:myBets', { pets: {} });
  broadcastPetRaceState();
}

async function refundAndResetPetRaceRoom() {
  clearPetRaceTimers();
  for (const [telegramId, entry] of petRaceRoom.bets.entries()) {
    const refund = Object.values(entry.pets || {}).reduce((s, v) => s + (Number(v) || 0), 0);
    if (refund > 0) {
      const credit = await pool.query(`
        UPDATE game_wallets
        SET balance = balance + $2, updated_at = CURRENT_TIMESTAMP
        WHERE telegram_id = $1
        RETURNING balance, matches_won AS "matchesWon"
      `, [telegramId, refund]);
      io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
        telegramId,
        balance: Math.max(0, Number(credit.rows[0]?.balance) || 0),
        matchesWon: Number(credit.rows[0]?.matchesWon) || 0
      });
    }
    io.to(`myplaylist:${telegramId}`).emit('petrace:myBets', { pets: {} });
  }
  resetPetRaceToBetting();
}

// ==================== THEME SYSTEM PHASE 3C ====================
// Telegram ID luôn được lấy từ initData đã xác minh, không nhận ID từ client.
// Theme mặc định là Neon Glass nếu người dùng chưa lưu lựa chọn riêng trong DB.
const DEFAULT_USER_THEME = 'neon-glass';
const ALLOWED_USER_THEMES = new Set([
  'default',
  'cyber',
  'christmas',
  'christmas_victorian',
  'tet_vietnam',
  'neon-glass',
  'sport_arena',
  'retro_cassette'
]);
app.post('/api/user/theme/read', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
  }

  const telegramId = String(auth.user.id);
  try {
    const result = await pool.query(`
      SELECT theme_id
      FROM user_theme_preferences
      WHERE telegram_id = $1
      LIMIT 1
    `, [telegramId]);

    return res.json({
      success: true,
      themeId: result.rows[0]?.theme_id || DEFAULT_USER_THEME
    });
  } catch (error) {
    console.error('❌ Không thể đọc Theme preference:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể tải giao diện đã lưu.'
    });
  }
});

app.post('/api/user/theme/save', async (req, res) => {
  const auth = validateTelegramInitData(req.body?.initData || '');
  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
  }

  const themeId = String(req.body?.themeId || '').trim();
  if (!ALLOWED_USER_THEMES.has(themeId)) {
    return res.status(400).json({
      success: false,
      message: 'Theme không hợp lệ.'
    });
  }

  const telegramId = String(auth.user.id);
  try {
    const result = await pool.query(`
      INSERT INTO user_theme_preferences (telegram_id, theme_id, updated_at)
      VALUES ($1, $2, CURRENT_TIMESTAMP)
      ON CONFLICT (telegram_id)
      DO UPDATE SET
        theme_id = EXCLUDED.theme_id,
        updated_at = CURRENT_TIMESTAMP
      RETURNING theme_id
    `, [telegramId, themeId]);

    // Phase 3D: chỉ phát realtime sau khi DB xác nhận lưu thành công.
    // Room được gắn với Telegram ID lấy từ initData đã xác thực, không từ client.
    io.to(`theme:${telegramId}`).emit('userThemeUpdated', {
      themeId: result.rows[0].theme_id
    });

    return res.json({
      success: true,
      themeId: result.rows[0].theme_id,
      message: 'Đã lưu giao diện.'
    });
  } catch (error) {
    console.error('❌ Không thể lưu Theme preference:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể lưu giao diện. Vui lòng thử lại.'
    });
  }
});

app.use(express.static(path.join(__dirname, 'public'), {
  etag: true,
  lastModified: true,
  setHeaders: (res, filePath) => {
    if (/\.(?:html|css|js)$/i.test(filePath)) {
      // Cho phép trình duyệt lưu cache trên đĩa nhưng luôn đối chiếu ETag với server:
      // trả 304 Not Modified (0 byte) khi chưa đổi, và cập nhật tức thì trên Telegram WebView khi deploy mới.
      res.setHeader('Cache-Control', 'no-cache');
    }
  }
}));


// ==================== ADMIN AUTH HELPER ====================
async function requireTelegramAdmin(req, res) {
  const initData = req.body?.initData || '';
  const auth = validateTelegramInitData(initData);

  if (!auth.valid) {
    res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
    return { ok: false };
  }

  const telegramId = String(auth.user.id);
  if (!(await isAdmin(telegramId))) {
    res.status(403).json({
      success: false,
      message: 'Bạn không có quyền Admin.'
    });
    return { ok: false };
  }

  return { ok: true, user: auth.user };
}

// ==================== MY PLAYLIST USER MANAGEMENT (PHASE 4B) ====================
// Admin/Owner được xem danh sách tài khoản đã đăng ký My Playlist.
// Quyền được xác thực từ Telegram initData ở server; không nhận telegramId từ client.
app.get('/api/my-playlist-users', async (req, res) => {
  const initData = req.query?.initData || '';
  const auth = validateTelegramInitData(initData);

  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
  }

  const requesterId = String(auth.user.id);
  const requesterRole = await getAdminRole(requesterId);

  if (requesterRole !== 'owner' && requesterRole !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Bạn không có quyền xem danh sách người dùng My Playlist.'
    });
  }

  // Chuẩn hóa khoảng trắng để tìm tên đầy đủ ổn định, ví dụ: "Duc Viet Sin".
  const search = String(req.query?.search || '').trim().replace(/\s+/g, ' ').slice(0, 100);

  try {
    const result = await pool.query(`
      SELECT
        m.telegram_id,
        m.registered_at,
        m.last_seen_at,
        m.is_locked,
        u.username,
        u.first_name,
        u.last_name,
        COUNT(DISTINCT p.id)::INTEGER AS playlist_count,
        COUNT(ps.id)::INTEGER AS song_count
      FROM my_playlist_users m
      LEFT JOIN users u
        ON u.telegram_id = m.telegram_id
      LEFT JOIN playlists p
        ON p.telegram_id = m.telegram_id
      LEFT JOIN playlist_songs ps
        ON ps.playlist_id = p.id
      WHERE (
        $1 = ''
        OR m.telegram_id ILIKE '%' || $1 || '%'
        OR COALESCE(u.username, '') ILIKE '%' || $1 || '%'
        OR COALESCE(u.first_name, '') ILIKE '%' || $1 || '%'
        OR COALESCE(u.last_name, '') ILIKE '%' || $1 || '%'
        OR CONCAT_WS(' ', NULLIF(TRIM(u.first_name), ''), NULLIF(TRIM(u.last_name), '')) ILIKE '%' || $1 || '%' 
      )
      GROUP BY
        m.telegram_id,
        m.registered_at,
        m.last_seen_at,
        m.is_locked,
        u.username,
        u.first_name,
        u.last_name
      ORDER BY m.registered_at DESC, m.telegram_id ASC
      LIMIT 200
    `, [search]);

    const summaryResult = await pool.query(`
      SELECT
        COUNT(DISTINCT m.telegram_id)::INTEGER AS user_count,
        COUNT(DISTINCT m.telegram_id) FILTER (WHERE m.is_locked = TRUE)::INTEGER AS locked_user_count,
        COUNT(DISTINCT p.id)::INTEGER AS playlist_count,
        COUNT(ps.id)::INTEGER AS song_count
      FROM my_playlist_users m
      LEFT JOIN playlists p
        ON p.telegram_id = m.telegram_id
      LEFT JOIN playlist_songs ps
        ON ps.playlist_id = p.id
    `);

    const summary = summaryResult.rows[0] || {
      user_count: 0,
      locked_user_count: 0,
      playlist_count: 0,
      song_count: 0
    };

    return res.json({
      success: true,
      requesterRole,
      total: result.rows.length,
      users: result.rows,
      summary
    });
  } catch (error) {
    console.error('❌ Không thể lấy danh sách người dùng My Playlist:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể lấy danh sách người dùng My Playlist.'
    });
  }
});

// ==================== MY PLAYLIST USER DETAIL (PHASE 4C) ====================
// Read-only detail for Admin/Owner. Playlist song contents are Owner-only.
app.get('/api/my-playlist-users/:telegramId', async (req, res) => {
  const initData = req.query?.initData || '';
  const auth = validateTelegramInitData(initData);

  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
  }

  const requesterId = String(auth.user.id);
  const requesterRole = await getAdminRole(requesterId);

  if (requesterRole !== 'owner' && requesterRole !== 'admin') {
    return res.status(403).json({
      success: false,
      message: 'Bạn không có quyền xem chi tiết người dùng My Playlist.'
    });
  }

  const targetTelegramId = String(req.params.telegramId || '').trim();
  if (!/^\d+$/.test(targetTelegramId)) {
    return res.status(400).json({
      success: false,
      message: 'Telegram ID không hợp lệ.'
    });
  }

  try {
    const userResult = await pool.query(`
      SELECT
        m.telegram_id,
        m.registered_at,
        m.last_seen_at,
        m.is_locked,
        u.username,
        u.first_name,
        u.last_name
      FROM my_playlist_users m
      LEFT JOIN users u
        ON u.telegram_id = m.telegram_id
      WHERE m.telegram_id = $1
      LIMIT 1
    `, [targetTelegramId]);

    if (userResult.rowCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy người dùng My Playlist.'
      });
    }

    const playlistsResult = await pool.query(`
      SELECT
        p.id,
        p.name,
        p.created_at,
        p.updated_at,
        COUNT(ps.id)::INTEGER AS song_count
      FROM playlists p
      LEFT JOIN playlist_songs ps
        ON ps.playlist_id = p.id
      WHERE p.telegram_id = $1
      GROUP BY p.id, p.name, p.created_at, p.updated_at
      ORDER BY p.created_at DESC, p.id DESC
    `, [targetTelegramId]);

    let songsByPlaylist = new Map();

    // Chỉ Owner mới được nhận nội dung bài hát của playlist.
    if (requesterRole === 'owner') {
      const songsResult = await pool.query(`
        SELECT
          ps.id,
          ps.playlist_id,
          ps.youtube_video_id,
          ps.youtube_url,
          ps.title,
          ps.thumbnail_url,
          ps.position,
          ps.created_at
        FROM playlist_songs ps
        INNER JOIN playlists p
          ON p.id = ps.playlist_id
        WHERE p.telegram_id = $1
        ORDER BY ps.playlist_id ASC, ps.position ASC, ps.id ASC
      `, [targetTelegramId]);

      songsByPlaylist = songsResult.rows.reduce((map, song) => {
        const key = String(song.playlist_id);
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(song);
        return map;
      }, new Map());
    }

    const user = userResult.rows[0];
    const playlists = playlistsResult.rows.map(playlist => ({
      ...playlist,
      songs: requesterRole === 'owner'
        ? (songsByPlaylist.get(String(playlist.id)) || [])
        : undefined
    }));
    const totalSongCount = playlists.reduce((sum, playlist) => sum + (Number(playlist.song_count) || 0), 0);

    return res.json({
      success: true,
      requesterRole,
      user,
      playlists,
      summary: {
        playlistCount: playlists.length,
        songCount: totalSongCount
      }
    });
  } catch (error) {
    console.error('❌ Không thể lấy chi tiết người dùng My Playlist:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể tải chi tiết người dùng My Playlist.'
    });
  }
});

// ==================== MY PLAYLIST USER LOCK (PHASE 4D) ====================
// Chỉ Owner được khóa/mở khóa quyền sử dụng My Playlist. Dữ liệu playlist không bị xóa.
async function requireMyPlaylistOwner(req, res) {
  const initData = req.body?.initData || req.query?.initData || '';
  const auth = validateTelegramInitData(initData);
  if (!auth.valid) {
    res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
    return { ok: false };
  }

  const requesterId = String(auth.user.id);
  const requesterRole = await getAdminRole(requesterId);
  if (requesterRole !== 'owner') {
    res.status(403).json({
      success: false,
      message: 'Chỉ Owner mới có quyền khóa hoặc mở khóa My Playlist.'
    });
    return { ok: false };
  }

  return { ok: true, telegramId: requesterId, requesterRole };
}

async function setMyPlaylistUserLock(req, res, locked) {
  const auth = await requireMyPlaylistOwner(req, res);
  if (!auth.ok) return;

  const targetTelegramId = String(req.params.telegramId || '').trim();
  if (!/^\d+$/.test(targetTelegramId)) {
    return res.status(400).json({
      success: false,
      message: 'Telegram ID không hợp lệ.'
    });
  }

  try {
    const result = await pool.query(`
      UPDATE my_playlist_users
      SET is_locked = $1
      WHERE telegram_id = $2
      RETURNING telegram_id, is_locked
    `, [locked, targetTelegramId]);

    if (result.rowCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy người dùng My Playlist.'
      });
    }

    broadcastMyPlaylistChanged(targetTelegramId, {
      action: locked ? 'lock_user' : 'unlock_user',
      locked
    });

    return res.json({
      success: true,
      telegramId: targetTelegramId,
      locked
    });
  } catch (error) {
    console.error(`❌ Không thể ${locked ? 'khóa' : 'mở khóa'} My Playlist user:`, error.message);
    return res.status(500).json({
      success: false,
      message: `Không thể ${locked ? 'khóa' : 'mở khóa'} người dùng My Playlist.`
    });
  }
}

app.patch('/api/my-playlist-users/:telegramId/lock', async (req, res) => {
  return setMyPlaylistUserLock(req, res, true);
});

app.patch('/api/my-playlist-users/:telegramId/unlock', async (req, res) => {
  return setMyPlaylistUserLock(req, res, false);
});

// ==================== ADMIN MANAGEMENT (STEP 8E) ====================
// Owner-only core APIs. UI và realtime revoke được để sang các bước tiếp theo.

app.get('/api/admin-users', async (req, res) => {
  // GET không có body, nên lấy initData từ query chỉ dành cho endpoint này.
  const initData = req.query?.initData || '';
  const auth = validateTelegramInitData(initData);

  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
  }

  const requesterId = String(auth.user.id);
  if ((await getAdminRole(requesterId)) !== 'owner') {
    return res.status(403).json({
      success: false,
      message: 'Chỉ Owner mới có quyền xem danh sách Admin.'
    });
  }

  try {
    const result = await pool.query(`
      SELECT
        a.telegram_id,
        a.role,
        a.granted_by,
        a.created_at,
        a.updated_at,
        u.username,
        u.first_name,
        u.last_name,
        u.last_seen_at
      FROM admin_users a
      LEFT JOIN users u ON u.telegram_id = a.telegram_id
      ORDER BY
        CASE WHEN a.role = 'owner' THEN 0 ELSE 1 END,
        a.created_at ASC,
        a.telegram_id ASC
    `);

    return res.json({
      success: true,
      admins: result.rows
    });
  } catch (error) {
    console.error('❌ Không thể lấy danh sách Admin:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể lấy danh sách Admin.'
    });
  }
});

app.post('/api/admin-users/grant', async (req, res) => {
  const auth = await requireTelegramOwner(req, res);
  if (!auth.ok) return;

  const targetId = normalizeManagedTelegramId(req.body?.telegramId);
  if (!targetId) {
    return res.status(400).json({
      success: false,
      message: 'Telegram ID không hợp lệ.'
    });
  }

  const ownerId = String(auth.user.id);

  try {
    // Không cho phép dùng API Admin để thay đổi role owner.
    const existing = await pool.query(
      'SELECT role FROM admin_users WHERE telegram_id = $1 LIMIT 1',
      [targetId]
    );

    if (existing.rows[0]?.role === 'owner' || ADMIN_IDS.has(targetId)) {
      return res.status(409).json({
        success: false,
        message: 'Tài khoản này là Owner được bảo vệ, không cần cấp quyền Admin.'
      });
    }

    // Cố gắng lấy tên/username từ Telegram trước khi ghi quyền.
    // Không để lỗi Bot API làm thất bại thao tác cấp quyền.
    await resolveAndUpsertTelegramUser(targetId);

    const result = await pool.query(`
      INSERT INTO admin_users (telegram_id, role, granted_by, created_at, updated_at)
      VALUES ($1, 'admin', $2, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT (telegram_id)
      DO UPDATE SET
        role = 'admin',
        granted_by = EXCLUDED.granted_by,
        updated_at = CURRENT_TIMESTAMP
      RETURNING telegram_id, role, granted_by, created_at, updated_at
    `, [targetId, ownerId]);

    await refreshRealtimeAdminPermission(targetId, 'admin');

    await logAdminAudit({
      actorTelegramId: ownerId,
      action: 'grant_admin',
      targetTelegramId: targetId,
      details: {
        role: 'admin'
      }
    });

    return res.json({
      success: true,
      message: 'Đã cấp quyền Admin.',
      admin: result.rows[0]
    });
  } catch (error) {
    console.error('❌ Không thể cấp quyền Admin:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể cấp quyền Admin.'
    });
  }
});

app.post('/api/admin-users/revoke', async (req, res) => {
  const auth = await requireTelegramOwner(req, res);
  if (!auth.ok) return;

  const targetId = normalizeManagedTelegramId(req.body?.telegramId);
  if (!targetId) {
    return res.status(400).json({
      success: false,
      message: 'Telegram ID không hợp lệ.'
    });
  }

  try {
    // Owner/bootstrap owner luôn được bảo vệ khỏi revoke qua API này.
    if (ADMIN_IDS.has(targetId)) {
      return res.status(409).json({
        success: false,
        message: 'Không thể thu hồi Owner bootstrap/emergency.'
      });
    }

    const existing = await pool.query(
      'SELECT role FROM admin_users WHERE telegram_id = $1 LIMIT 1',
      [targetId]
    );

    if (existing.rows[0]?.role === 'owner') {
      return res.status(409).json({
        success: false,
        message: 'Không thể thu hồi quyền Owner.'
      });
    }

    const result = await pool.query(
      `DELETE FROM admin_users WHERE telegram_id = $1 AND role = 'admin' RETURNING telegram_id, role`,
      [targetId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy tài khoản Admin để thu hồi.'
      });
    }

    await refreshRealtimeAdminPermission(targetId, null);

    await logAdminAudit({
      actorTelegramId: String(auth.user.id),
      action: 'revoke_admin',
      targetTelegramId: targetId,
      details: {
        role: 'admin'
      }
    });

    return res.json({
      success: true,
      message: 'Đã thu hồi quyền Admin.',
      admin: result.rows[0]
    });
  } catch (error) {
    console.error('❌ Không thể thu hồi quyền Admin:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể thu hồi quyền Admin.'
    });
  }
});

// Step 8H: Owner-only audit history.
// Chỉ trả về log gần nhất; không có API sửa/xóa log.
app.get('/api/admin-audit-logs', async (req, res) => {
  const initData = req.query?.initData || '';
  const auth = validateTelegramInitData(initData);

  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
  }

  const requesterId = String(auth.user.id);
  if ((await getAdminRole(requesterId)) !== 'owner') {
    return res.status(403).json({
      success: false,
      message: 'Chỉ Owner mới có quyền xem Audit Log.'
    });
  }

  try {
    const result = await pool.query(`
      SELECT
        id,
        actor_telegram_id,
        action,
        target_telegram_id,
        details,
        created_at
      FROM admin_audit_logs
      ORDER BY created_at DESC, id DESC
      LIMIT 100
    `);

    return res.json({
      success: true,
      logs: result.rows
    });
  } catch (error) {
    console.error('❌ Không thể lấy Admin audit log:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Không thể lấy Audit Log.'
    });
  }
});

// ==================== YOUTUBE TITLE ====================
async function getYouTubeTitle(url) {
  // Timeout 5s: tránh request /api/submit treo vĩnh viễn nếu YouTube chậm.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const oembedUrl =
      `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;

    const response = await fetch(oembedUrl, { signal: controller.signal });

    if (!response.ok) {
      console.warn(`⚠️ Không lấy được YouTube title: HTTP ${response.status}`);
      return 'Bài hát YouTube';
    }

    const data = await response.json();
    return data.title || 'Bài hát YouTube';
  } catch (error) {
    console.error('❌ Lỗi lấy YouTube title:', error);
    return 'Bài hát YouTube';
  } finally {
    clearTimeout(timeout);
  }
}

// ==================== YOUTUBE URL VALIDATION ====================
// (Đã chuyển sang public/shared/youtube.js — dùng chung với client)
// Lưu ý: static middleware (dòng dưới) sẽ phục vụ /shared/youtube.js cho client.

// ==================== AUTO PLAY STATE ====================
// 0 = Phát 1 bài rồi dừng | 2 = Phát ngẫu nhiên
let autoPlayMode = 0;
let autoPlayControllerSocketId = null;

function setAutoPlayState(mode, controllerSocketId = null) {
  autoPlayMode = Number(mode) || 0;
  autoPlayControllerSocketId = autoPlayMode === 0
    ? null
    : (controllerSocketId || null);
}

function broadcastAutoPlayState() {
  io.emit('autoPlayMode', {
    mode: autoPlayMode,
    controllerSocketId: autoPlayControllerSocketId
  });
}

// Chế độ phát được quyết định duy nhất bởi số bài trong danh sách.
// Từ 2 bài trở lên: phát ngẫu nhiên; 0 hoặc 1 bài: phát một bài rồi dừng.
function syncAutoPlayModeWithSongCount() {
  if (songs.length >= 2) {
    let controller = io.sockets.sockets.get(autoPlayControllerSocketId);
    if (!controller || controller.authenticated !== true || controller.isAdmin !== true) {
      controller = Array.from(io.sockets.sockets.values()).find(
        candidate => candidate.authenticated === true && candidate.isAdmin === true
      ) || null;
    }
    setAutoPlayState(2, controller?.id || null);
  } else {
    setAutoPlayState(0);
  }
  broadcastAutoPlayState();
}

function broadcastState() {
  io.emit('stateUpdate', {
    isFormOpen,
    songs,
    lastWinner,
    lastAction,
    autoPlayMode,
    controllerSocketId: autoPlayControllerSocketId,
    blockedSongs,
    playback: getPlaybackState(),
    volume: getGlobalVolume(),
    volumeVersion: globalVolumeVersion,
    online: getOnlineSummary()
  });
}


// ==================== MY PLAYLIST REALTIME SYNC ====================
function broadcastMyPlaylistChanged(telegramId, payload = {}) {
  if (!telegramId) return;
  const targetTelegramId = String(telegramId);
  const event = {
    ...payload,
    telegramId: targetTelegramId
  };
  io.to(`myplaylist:${targetTelegramId}`).emit('myPlaylistChanged', event);
  io.to(`myplaylist-watch:${targetTelegramId}`).emit('myPlaylistChanged', event);
}

// ==================== MY PLAYLIST PHASE 1 ====================
// My Playlist registration is independent from Admin permission.
// The Telegram ID that determines ownership always comes from validated initData.
async function requireMyPlaylistUser(req, res, { autoRegisterAdmin = true, requireWriteAccess = false } = {}) {
  const initData = req.body?.initData || req.query?.initData || '';
  const auth = validateTelegramInitData(initData);

  if (!auth.valid) {
    res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
    return { ok: false };
  }

  const telegramId = String(auth.user.id);
  const adminRole = await getAdminRole(telegramId);
  const isAdminUser = adminRole === 'owner' || adminRole === 'admin';

  try {
    if (autoRegisterAdmin && isAdminUser) {
      const adminRegistration = await pool.query(`
        INSERT INTO my_playlist_users (telegram_id)
        VALUES ($1)
        ON CONFLICT (telegram_id)
        DO UPDATE SET last_seen_at = CURRENT_TIMESTAMP
        RETURNING is_locked
      `, [telegramId]);
      const locked = adminRegistration.rows[0]?.is_locked === true;
      if (requireWriteAccess && locked) {
        res.status(423).json({
          success: false,
          code: 'MY_PLAYLIST_LOCKED',
          message: 'Tài khoản My Playlist của bạn đang bị khóa.'
        });
        return { ok: false, locked: true };
      }
      return { ok: true, user: auth.user, telegramId, adminRole, registered: true, locked };
    }

    const result = await pool.query(`
      SELECT telegram_id, is_locked
      FROM my_playlist_users
      WHERE telegram_id = $1
      LIMIT 1
    `, [telegramId]);

    if (result.rowCount === 0) {
      res.status(403).json({
        success: false,
        code: 'MY_PLAYLIST_NOT_REGISTERED',
        message: 'Bạn chưa đăng ký My Playlist.'
      });
      return { ok: false };
    }

    const locked = result.rows[0]?.is_locked === true;

    await pool.query(`
      UPDATE my_playlist_users
      SET last_seen_at = CURRENT_TIMESTAMP
      WHERE telegram_id = $1
    `, [telegramId]);

    if (requireWriteAccess && locked) {
      res.status(423).json({
        success: false,
        code: 'MY_PLAYLIST_LOCKED',
        message: 'Tài khoản My Playlist của bạn đang bị khóa.'
      });
      return { ok: false, locked: true };
    }

    return { ok: true, user: auth.user, telegramId, adminRole, registered: true, locked };
  } catch (error) {
    console.error('❌ Không thể kiểm tra My Playlist user:', error.message);
    res.status(500).json({
      success: false,
      message: 'Không thể kiểm tra đăng ký My Playlist.'
    });
    return { ok: false };
  }
}

app.post('/api/my-playlist/register', async (req, res) => {
  const initData = req.body?.initData || '';
  const auth = validateTelegramInitData(initData);

  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: `Xác thực Telegram thất bại: ${auth.message}`
    });
  }

  const telegramId = String(auth.user.id);
  const submittedTelegramId = normalizeManagedTelegramId(req.body?.telegramId);

  try {
    const adminRole = await getAdminRole(telegramId);
    const isAdminUser = adminRole === 'owner' || adminRole === 'admin';

    // Admin/Owner được đăng ký tự động; không cần nhập ID.
    if (!isAdminUser && submittedTelegramId !== telegramId) {
      return res.status(400).json({
        success: false,
        message: 'Telegram ID không khớp với tài khoản Telegram hiện tại.'
      });
    }

    await pool.query(`
      INSERT INTO my_playlist_users (telegram_id)
      VALUES ($1)
      ON CONFLICT (telegram_id)
      DO UPDATE SET last_seen_at = CURRENT_TIMESTAMP
    `, [telegramId]);

    return res.json({
      success: true,
      telegramId,
      registered: true,
      autoRegistered: isAdminUser
    });
  } catch (error) {
    console.error('❌ Không thể đăng ký My Playlist:', error);
    return res.status(500).json({
      success: false,
      message: 'Không thể đăng ký My Playlist.'
    });
  }
});

app.get('/api/my-playlists', async (req, res) => {
  const auth = await requireMyPlaylistUser(req, res);
  if (!auth.ok) return;

  try {
    const result = await pool.query(`
      SELECT
        p.id,
        p.name,
        p.created_at AS "createdAt",
        p.updated_at AS "updatedAt",
        COUNT(ps.id)::INTEGER AS "songCount"
      FROM playlists p
      LEFT JOIN playlist_songs ps ON ps.playlist_id = p.id
      WHERE p.telegram_id = $1
      GROUP BY p.id
      ORDER BY p.created_at ASC, p.id ASC
    `, [auth.telegramId]);

    return res.json({ success: true, locked: auth.locked === true, playlists: result.rows });
  } catch (error) {
    console.error('❌ Không thể tải My Playlists:', error);
    return res.status(500).json({ success: false, message: 'Không thể tải playlist.' });
  }
});

app.post('/api/my-playlists', async (req, res) => {
  const auth = await requireMyPlaylistUser(req, res, { requireWriteAccess: true });
  if (!auth.ok) return;

  const name = String(req.body?.name ?? '').trim();
  if (!name || name.length > 100) {
    return res.status(400).json({
      success: false,
      message: 'Tên playlist phải từ 1 đến 100 ký tự.'
    });
  }

  try {
    const result = await pool.query(`
      INSERT INTO playlists (telegram_id, name)
      VALUES ($1, $2)
      RETURNING
        id,
        name,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
    `, [auth.telegramId, name]);

    broadcastMyPlaylistChanged(auth.telegramId, {
      action: 'create_playlist',
      playlistId: result.rows[0].id
    });

    return res.status(201).json({ success: true, playlist: result.rows[0] });
  } catch (error) {
    console.error('❌ Không thể tạo My Playlist:', error);
    return res.status(500).json({ success: false, message: 'Không thể tạo playlist.' });
  }
});

app.patch('/api/my-playlists/:id', async (req, res) => {
  const auth = await requireMyPlaylistUser(req, res, { requireWriteAccess: true });
  if (!auth.ok) return;

  const playlistId = Number.parseInt(req.params.id, 10);
  const name = String(req.body?.name ?? '').trim();
  if (!Number.isInteger(playlistId) || playlistId <= 0) {
    return res.status(400).json({ success: false, message: 'ID playlist không hợp lệ.' });
  }
  if (!name || name.length > 100) {
    return res.status(400).json({ success: false, message: 'Tên playlist phải từ 1 đến 100 ký tự.' });
  }

  try {
    const result = await pool.query(`
      UPDATE playlists
      SET name = $1, updated_at = CURRENT_TIMESTAMP
      WHERE id = $2 AND telegram_id = $3
      RETURNING
        id,
        name,
        created_at AS "createdAt",
        updated_at AS "updatedAt"
    `, [name, playlistId, auth.telegramId]);

    if (result.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy playlist.' });
    }

    broadcastMyPlaylistChanged(auth.telegramId, {
      action: 'rename_playlist',
      playlistId
    });

    return res.json({ success: true, playlist: result.rows[0] });
  } catch (error) {
    console.error('❌ Không thể đổi tên My Playlist:', error);
    return res.status(500).json({ success: false, message: 'Không thể cập nhật playlist.' });
  }
});

app.delete('/api/my-playlists/:id', async (req, res) => {
  const auth = await requireMyPlaylistUser(req, res, { requireWriteAccess: true });
  if (!auth.ok) return;

  const playlistId = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(playlistId) || playlistId <= 0) {
    return res.status(400).json({ success: false, message: 'ID playlist không hợp lệ.' });
  }

  try {
    const result = await pool.query(`
      DELETE FROM playlists
      WHERE id = $1 AND telegram_id = $2
      RETURNING id
    `, [playlistId, auth.telegramId]);

    if (result.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy playlist.' });
    }

    broadcastMyPlaylistChanged(auth.telegramId, {
      action: 'delete_playlist',
      playlistId
    });

    return res.json({ success: true, deletedPlaylistId: result.rows[0].id });
  } catch (error) {
    console.error('❌ Không thể xóa My Playlist:', error);
    return res.status(500).json({ success: false, message: 'Không thể xóa playlist.' });
  }
});

app.get('/api/my-playlists/:id/songs', async (req, res) => {
  const auth = await requireMyPlaylistUser(req, res);
  if (!auth.ok) return;

  const playlistId = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(playlistId) || playlistId <= 0) {
    return res.status(400).json({ success: false, message: 'ID playlist không hợp lệ.' });
  }

  try {
    const playlistResult = await pool.query(`
      SELECT id, name
      FROM playlists
      WHERE id = $1 AND telegram_id = $2
      LIMIT 1
    `, [playlistId, auth.telegramId]);

    if (playlistResult.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy playlist.' });
    }

    const songsResult = await pool.query(`
      SELECT
        ps.id,
        ps.youtube_video_id AS "youtubeVideoId",
        ps.youtube_url AS "youtubeUrl",
        ps.title,
        ps.thumbnail_url AS "thumbnailUrl",
        ps.position,
        ps.created_at AS "createdAt",
        EXISTS (
          SELECT 1
          FROM songs s
          WHERE s.video_id = ps.youtube_video_id
        ) AS "inGems"
      FROM playlist_songs ps
      WHERE ps.playlist_id = $1
      ORDER BY ps.position ASC, ps.id ASC
    `, [playlistId]);

    // Phase 4A.1: tự bổ sung title cho các bài cũ chưa có title.
    // Chỉ gọi YouTube cho những dòng thiếu title; title đã có sẽ không gọi lại.
    const missingTitleSongs = songsResult.rows.filter(song => !String(song.title || '').trim());
    let titleUpdated = false;

    if (missingTitleSongs.length > 0) {
      const resolvedTitles = await Promise.all(
        missingTitleSongs.map(async song => ({
          id: song.id,
          title: await getYouTubeTitle(song.youtubeUrl)
        }))
      );

      for (const item of resolvedTitles) {
        const resolvedTitle = String(item.title || '').trim();
        if (!resolvedTitle || resolvedTitle === 'Bài hát YouTube') continue;

        const updateResult = await pool.query(
          `UPDATE playlist_songs
           SET title = $1
           WHERE id = $2 AND playlist_id = $3 AND (title IS NULL OR BTRIM(title) = '')`,
          [resolvedTitle, item.id, playlistId]
        );

        if (updateResult.rowCount > 0) {
          titleUpdated = true;
          const song = songsResult.rows.find(row => Number(row.id) === Number(item.id));
          if (song) song.title = resolvedTitle;
        }
      }
    }

    if (titleUpdated && typeof broadcastMyPlaylistChanged === 'function') {
      broadcastMyPlaylistChanged(auth.telegramId, {
        action: 'update_song_title',
        playlistId
      });
    }

    return res.json({
      success: true,
      playlist: playlistResult.rows[0],
      songs: songsResult.rows
    });
  } catch (error) {
    console.error('❌ Không thể tải bài hát My Playlist:', error);
    return res.status(500).json({ success: false, message: 'Không thể tải bài hát.' });
  }
});

app.post('/api/my-playlists/:id/songs', async (req, res) => {
  const auth = await requireMyPlaylistUser(req, res, { requireWriteAccess: true });
  if (!auth.ok) return;

  const playlistId = Number.parseInt(req.params.id, 10);
  const youtubeUrl = String(req.body?.youtubeUrl ?? req.body?.url ?? '').trim();
  if (!Number.isInteger(playlistId) || playlistId <= 0) {
    return res.status(400).json({ success: false, message: 'ID playlist không hợp lệ.' });
  }
  if (!youtubeUrl || youtubeUrl.length > 500) {
    return res.status(400).json({ success: false, message: 'Link YouTube không hợp lệ.' });
  }

  const videoId = getYouTubeVideoId(youtubeUrl);
  if (!videoId) {
    return res.status(400).json({ success: false, message: 'Link YouTube không hợp lệ.' });
  }

  const requestedTitle = String(req.body?.title ?? '').trim().slice(0, 500) || null;
  const title = requestedTitle || await getYouTubeTitle(youtubeUrl);
  const thumbnailUrl = String(req.body?.thumbnailUrl ?? '').trim().slice(0, 1000) ||
    `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;

  try {
    const playlistResult = await pool.query(`
      SELECT id
      FROM playlists
      WHERE id = $1 AND telegram_id = $2
      LIMIT 1
    `, [playlistId, auth.telegramId]);
    if (playlistResult.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy playlist.' });
    }

    const maxPositionResult = await pool.query(`
      SELECT COALESCE(MAX(position), -1) AS max_position
      FROM playlist_songs
      WHERE playlist_id = $1
    `, [playlistId]);
    const nextPosition = Number(maxPositionResult.rows[0].max_position) + 1;

    const result = await pool.query(`
      INSERT INTO playlist_songs (
        playlist_id, youtube_video_id, youtube_url, title, thumbnail_url, position
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (playlist_id, youtube_video_id) DO NOTHING
      RETURNING
        id,
        youtube_video_id AS "youtubeVideoId",
        youtube_url AS "youtubeUrl",
        title,
        thumbnail_url AS "thumbnailUrl",
        position,
        created_at AS "createdAt"
    `, [playlistId, videoId, youtubeUrl, title, thumbnailUrl, nextPosition]);

    if (result.rowCount === 0) {
      return res.status(409).json({ success: false, message: 'Bài hát này đã có trong playlist.' });
    }

    await pool.query(
      'UPDATE playlists SET updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND telegram_id = $2',
      [playlistId, auth.telegramId]
    );

    broadcastMyPlaylistChanged(auth.telegramId, {
      action: 'add_song',
      playlistId,
      songId: result.rows[0].id
    });

    return res.status(201).json({ success: true, song: result.rows[0] });
  } catch (error) {
    console.error('❌ Không thể thêm bài hát vào My Playlist:', error);
    return res.status(500).json({ success: false, message: 'Không thể thêm bài hát vào playlist.' });
  }
});

app.delete('/api/my-playlists/:id/songs/:songId', async (req, res) => {
  const auth = await requireMyPlaylistUser(req, res, { requireWriteAccess: true });
  if (!auth.ok) return;

  const playlistId = Number.parseInt(req.params.id, 10);
  const songId = Number.parseInt(req.params.songId, 10);
  if (!Number.isInteger(playlistId) || playlistId <= 0 || !Number.isInteger(songId) || songId <= 0) {
    return res.status(400).json({ success: false, message: 'ID playlist/bài hát không hợp lệ.' });
  }

  try {
    const result = await pool.query(`
      DELETE FROM playlist_songs ps
      USING playlists p
      WHERE ps.id = $1
        AND ps.playlist_id = p.id
        AND p.id = $2
        AND p.telegram_id = $3
      RETURNING ps.id
    `, [songId, playlistId, auth.telegramId]);

    if (result.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'Không tìm thấy bài hát trong playlist.' });
    }

    await pool.query(
      'UPDATE playlists SET updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND telegram_id = $2',
      [playlistId, auth.telegramId]
    );

    broadcastMyPlaylistChanged(auth.telegramId, {
      action: 'delete_song',
      playlistId,
      songId: result.rows[0].id
    });

    return res.json({ success: true, deletedSongId: result.rows[0].id });
  } catch (error) {
    console.error('❌ Không thể xóa bài hát My Playlist:', error);
    return res.status(500).json({ success: false, message: 'Không thể xóa bài hát.' });
  }
});

app.patch('/api/my-playlists/:id/songs/reorder', async (req, res) => {
  const auth = await requireMyPlaylistUser(req, res, { requireWriteAccess: true });
  if (!auth.ok) return;

  const playlistId = Number.parseInt(req.params.id, 10);
  const songIds = Array.isArray(req.body?.songIds) ? req.body.songIds : null;
  if (!Number.isInteger(playlistId) || playlistId <= 0 || !songIds || songIds.length === 0) {
    return res.status(400).json({ success: false, message: 'Danh sách thứ tự bài hát không hợp lệ.' });
  }

  const normalizedSongIds = songIds.map(id => Number.parseInt(id, 10));
  if (normalizedSongIds.some(id => !Number.isInteger(id) || id <= 0) ||
      new Set(normalizedSongIds).size !== normalizedSongIds.length) {
    return res.status(400).json({ success: false, message: 'Danh sách thứ tự bài hát không hợp lệ.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const playlistResult = await client.query(`
      SELECT id
      FROM playlists
      WHERE id = $1 AND telegram_id = $2
      FOR UPDATE
    `, [playlistId, auth.telegramId]);
    if (playlistResult.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, message: 'Không tìm thấy playlist.' });
    }

    const songsResult = await client.query(`
      SELECT id
      FROM playlist_songs
      WHERE playlist_id = $1
      ORDER BY position ASC, id ASC
    `, [playlistId]);
    const existingIds = songsResult.rows.map(row => Number(row.id));

    if (existingIds.length !== normalizedSongIds.length ||
        existingIds.some(id => !normalizedSongIds.includes(id))) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        success: false,
        message: 'Danh sách sắp xếp không khớp với playlist hiện tại.'
      });
    }

    // Đưa position về khoảng trống trước khi gán lại thứ tự, tránh UNIQUE/index
    // tương lai trên position bị va chạm trong cùng một statement/transaction.
    await client.query(
      'UPDATE playlist_songs SET position = position + $1 WHERE playlist_id = $2',
      [normalizedSongIds.length + 1, playlistId]
    );

    for (let index = 0; index < normalizedSongIds.length; index += 1) {
      await client.query(
        'UPDATE playlist_songs SET position = $1 WHERE id = $2 AND playlist_id = $3',
        [index, normalizedSongIds[index], playlistId]
      );
    }

    await client.query(
      'UPDATE playlists SET updated_at = CURRENT_TIMESTAMP WHERE id = $1',
      [playlistId]
    );

    await client.query('COMMIT');

    broadcastMyPlaylistChanged(auth.telegramId, {
      action: 'reorder_songs',
      playlistId
    });

    return res.json({ success: true, songIds: normalizedSongIds });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('❌ Không thể lưu thứ tự My Playlist:', error);
    return res.status(500).json({ success: false, message: 'Không thể lưu thứ tự playlist.' });
  } finally {
    client.release();
  }
});

// ==================== API: SUBMIT SONG ====================
app.post('/api/submit', async (req, res) => {
  if (!isFormOpen) {
    return res.json({
      success: false,
      message: 'Form đã đóng, không thể gửi bài!'
    });
  }

  const { url, initData } = req.body;

  if (!url) {
    return res.json({
      success: false,
      message: 'Vui lòng nhập link bài hát!'
    });
  }

  const auth = validateTelegramInitData(initData);
  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: 'Xác thực Telegram thất bại!'
    });
  }

  const telegramUser = auth.user;
  const userName =
    [telegramUser.first_name, telegramUser.last_name]
      .filter(Boolean)
      .join(' ')
      .trim() || 'Người dùng';

  const cleanUrl = String(url).trim();

  if (cleanUrl.length > 500) {
    return res.json({
      success: false,
      message: 'Link quá dài!'
    });
  }

  const youtubeVideoId = getYouTubeVideoId(cleanUrl);

  if (!youtubeVideoId) {
    return res.json({
      success: false,
      message: 'Link YouTube không hợp lệ!'
    });
  }

  try {
    const title = await getYouTubeTitle(cleanUrl);

    // Phase 8J: serialize phần kiểm tra blacklist + INSERT + cập nhật cache.
    // Request lấy title không giữ mutation queue; chỉ phần state mutation mới
    // được tuần tự hóa để tránh race giữa submit/delete/unblock/reset.
    const result = await enqueueGameMutation(async () => {
      // Kiểm tra blacklist lại ngay trước INSERT để tránh TOCTOU race.
      const blockedResult = await pool.query(
        `
          SELECT
            id,
            title,
            url,
            blocked_reason AS "blockedReason"
          FROM blocked_songs
          WHERE video_id = $1
          LIMIT 1
        `,
        [youtubeVideoId]
      );

      if (blockedResult.rowCount > 0) {
        const blockedSong = blockedResult.rows[0];
        const reasonText = blockedSong.blockedReason === 'health_zero'
          ? 'Bài hát này thuộc dữ liệu blacklist lịch sử.'
          : 'Bài hát đã bị Admin chặn.';

        console.log(
          `🚫 Từ chối submit bài đã blacklist: video_id=${youtubeVideoId}`
        );

        return {
          success: false,
          message: `🚫 Bài hát này đang nằm trong blacklist. ${reasonText} Bạn cần được Admin gỡ chặn trước khi gửi lại.`
        };
      }

      // ON CONFLICT: chống race-condition — hai request submit cùng bài
      // đồng thời thì chỉ một dòng được ghi, request kia báo trùng.
      const insertResult = await pool.query(
        `
          INSERT INTO songs (
            url,
            video_id,
            title,
            user_name,
            telegram_id
          )
          VALUES ($1, $2, $3, $4, $5)
          ON CONFLICT (video_id) DO NOTHING
          RETURNING
            id,
            url,
            title,
            user_name AS user,
            telegram_id AS "telegramId",
            created_at
        `,
        [
          cleanUrl,
          youtubeVideoId,
          title,
          userName,
          String(telegramUser.id)
        ]
      );

      if (insertResult.rowCount === 0) {
        return {
          success: false,
          message: '⚠️ Bài hát này đã tồn tại trong danh sách!'
        };
      }

      songs.push(insertResult.rows[0]);
      songs.sort((a, b) => Number(a.id) - Number(b.id));
      syncAutoPlayModeWithSongCount();
      broadcastState();

      return { success: true, song: insertResult.rows[0] };
    });

    // Trả nguyên kết quả nghiệp vụ cho client.
    // Duplicate/blacklist không có result.song nên không được
    // truy cập result.song ở nhánh thất bại.
    if (!result.success) {
      return res.json(result);
    }

    console.log(
      `🎵 Đã lưu bài hát #${result.song.id} vào PostgreSQL: ${cleanUrl}`
    );

    return res.json({
      success: true,
      song: result.song
    });
  } catch (error) {
    console.error('❌ Lỗi lưu bài hát vào PostgreSQL:', error);
    res.status(500).json({
      success: false,
      message: 'Không thể lưu bài hát vào cơ sở dữ liệu!'
    });
  }
});

// ==================== API: SUBMIT SONG BATCH (PLAYLIST SCANNER) ====================
const SUBMIT_BATCH_MAX_ITEMS = 20;
const SUBMIT_BATCH_TITLE_CONCURRENCY = 5;

app.post('/api/submit-batch', async (req, res) => {
  if (!isFormOpen) {
    return res.json({
      success: false,
      code: 'FORM_CLOSED',
      message: 'Form đã đóng, không thể gửi bài!'
    });
  }

  const { items, initData } = req.body || {};

  const auth = validateTelegramInitData(initData);
  if (!auth.valid) {
    return res.status(401).json({
      success: false,
      message: 'Xác thực Telegram thất bại!'
    });
  }

  if (!Array.isArray(items) || items.length === 0 || items.length > SUBMIT_BATCH_MAX_ITEMS) {
    return res.status(400).json({
      success: false,
      message: `Danh sách gửi theo lô phải từ 1 đến ${SUBMIT_BATCH_MAX_ITEMS} bài hát.`
    });
  }

  const telegramUser = auth.user;
  const telegramIdStr = String(telegramUser.id);
  const userName =
    [telegramUser.first_name, telegramUser.last_name]
      .filter(Boolean)
      .join(' ')
      .trim() || 'Người dùng';

  try {
    // 1. Chuẩn hóa URL & trích xuất video_id trước khi vào hàng đợi.
    const preparedItems = items.map((rawItem, index) => {
      const cleanUrl = String(rawItem?.url ?? '').trim();

      if (!cleanUrl) {
        return { index, valid: false, videoId: null, message: 'Vui lòng nhập link bài hát!' };
      }

      if (cleanUrl.length > 500) {
        return { index, valid: false, videoId: null, message: 'Link quá dài!' };
      }

      const youtubeVideoId = getYouTubeVideoId(cleanUrl);
      if (!youtubeVideoId) {
        return { index, valid: false, videoId: null, message: 'Link YouTube không hợp lệ!' };
      }

      const rawTitle = String(rawItem?.title ?? '').trim().slice(0, 500);
      // Nếu client đã lấy được tiêu đề thật ở bước Preview thì tái sử dụng,
      // chỉ gọi lại YouTube oEmbed khi thiếu hoặc là chuỗi fallback "Video <id>".
      const hasResolvedClientTitle =
        Boolean(rawTitle) && rawTitle !== `Video ${youtubeVideoId}`;

      return {
        index,
        valid: true,
        cleanUrl,
        videoId: youtubeVideoId,
        title: hasResolvedClientTitle ? rawTitle : null
      };
    });

    // 2. Bổ sung tiêu đề cho các bài chưa có title (ngoài enqueueGameMutation để không giữ khóa).
    const needTitleItems = preparedItems.filter(item => item.valid && !item.title);
    for (let i = 0; i < needTitleItems.length; i += SUBMIT_BATCH_TITLE_CONCURRENCY) {
      const chunk = needTitleItems.slice(i, i + SUBMIT_BATCH_TITLE_CONCURRENCY);
      await Promise.all(
        chunk.map(async (item) => {
          item.title = await getYouTubeTitle(item.cleanUrl);
        })
      );
    }

    // 3. Ghi DB tuần tự hóa và chỉ phát broadcastState() đúng 1 lần cho cả lô.
    const batchOutcome = await enqueueGameMutation(async () => {
      if (!isFormOpen) {
        return {
          success: false,
          code: 'FORM_CLOSED',
          message: 'Form đã đóng, không thể gửi bài!'
        };
      }

      const validVideoIds = Array.from(
        new Set(preparedItems.filter(item => item.valid).map(item => item.videoId))
      );

      const blockedMap = new Map();
      if (validVideoIds.length > 0) {
        const blockedResult = await pool.query(
          `
            SELECT
              video_id AS "videoId",
              blocked_reason AS "blockedReason"
            FROM blocked_songs
            WHERE video_id = ANY($1::text[])
          `,
          [validVideoIds]
        );

        for (const row of blockedResult.rows) {
          blockedMap.set(String(row.videoId), row.blockedReason);
        }
      }

      const results = new Array(preparedItems.length);
      const insertedSongs = [];

      for (const item of preparedItems) {
        if (!item.valid) {
          results[item.index] = {
            index: item.index,
            videoId: null,
            status: 'failed',
            message: item.message
          };
          continue;
        }

        if (blockedMap.has(item.videoId)) {
          const blockedReason = blockedMap.get(item.videoId);
          const reasonText = blockedReason === 'health_zero'
            ? 'Bài hát này thuộc dữ liệu blacklist lịch sử.'
            : 'Bài hát đã bị Admin chặn.';

          results[item.index] = {
            index: item.index,
            videoId: item.videoId,
            status: 'blacklist',
            message: `🚫 Bài hát này đang nằm trong blacklist. ${reasonText} Bạn cần được Admin gỡ chặn trước khi gửi lại.`
          };
          continue;
        }

        const insertResult = await pool.query(
          `
            INSERT INTO songs (
              url,
              video_id,
              title,
              user_name,
              telegram_id
            )
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (video_id) DO NOTHING
            RETURNING
              id,
              url,
              title,
              user_name AS user,
              telegram_id AS "telegramId",
              created_at
          `,
          [
            item.cleanUrl,
            item.videoId,
            item.title || 'Bài hát YouTube',
            userName,
            telegramIdStr
          ]
        );

        if (insertResult.rowCount === 0) {
          results[item.index] = {
            index: item.index,
            videoId: item.videoId,
            status: 'duplicate',
            message: '⚠️ Bài hát này đã tồn tại trong danh sách!'
          };
          continue;
        }

        const savedSong = insertResult.rows[0];
        insertedSongs.push(savedSong);
        results[item.index] = {
          index: item.index,
          videoId: item.videoId,
          status: 'success',
          song: savedSong
        };
      }

      if (insertedSongs.length > 0) {
        songs.push(...insertedSongs);
        songs.sort((a, b) => Number(a.id) - Number(b.id));
        syncAutoPlayModeWithSongCount();
        broadcastState();
      }

      return {
        success: true,
        insertedCount: insertedSongs.length,
        results
      };
    });

    if (!batchOutcome.success) {
      return res.json(batchOutcome);
    }

    if (batchOutcome.insertedCount > 0) {
      console.log(
        `🎵 Đã lưu lô ${batchOutcome.insertedCount}/${items.length} bài hát từ Playlist Scanner vào PostgreSQL`
      );
    }

    return res.json({
      success: true,
      results: batchOutcome.results
    });
  } catch (error) {
    console.error('❌ Lỗi lưu lô bài hát vào PostgreSQL:', error);
    return res.status(500).json({
      success: false,
      message: 'Không thể lưu danh sách bài hát vào cơ sở dữ liệu!'
    });
  }
});

// ==================== API: AUTO PLAY MODE ====================
function canUseAdminSocketForTelegram(socketId, telegramId) {
  return isSocketOwnedByTelegramUser(socketId, telegramId);
}

app.post('/api/auto-play-mode', async (req, res) => {
  const auth = await requireTelegramAdmin(req, res);
  if (!auth.ok) return;

  // Chế độ không còn được điều khiển thủ công; số lượng bài hát quyết định.
  return res.status(409).json({
    success: false,
    mode: autoPlayMode,
    controllerSocketId: autoPlayControllerSocketId,
    message: 'Chế độ phát được tự động xác định theo số lượng bài hát.'
  });
});

// Chọn và phát bài ngẫu nhiên tiếp theo. Hàm này chỉ được gọi bên trong
// enqueueGameMutation để mọi thay đổi playback/list được tuần tự hóa.
async function advanceRandomPlaybackInQueue(expectedSongId, expectedVersion, initiatorSocketId) {
  if (isServerSpinInProgress()) {
    return {
      success: false,
      stale: true,
      message: 'Vòng quay đang quay, bỏ qua tín hiệu Auto Play.'
    };
  }

  if (autoPlayMode === 0) {
    return {
      success: false,
      stopAutoPlay: true,
      message: 'Danh sách hiện không còn đủ bài để phát ngẫu nhiên.'
    };
  }

  const currentId = playbackState.songId != null
    ? String(playbackState.songId)
    : (lastWinner?.id != null ? String(lastWinner.id) : null);

  if (currentId == null ||
      (lastWinner?.id != null && String(lastWinner.id) !== currentId) ||
      (expectedSongId != null && currentId !== String(expectedSongId)) ||
      (expectedVersion != null && Number(playbackState.version) !== Number(expectedVersion))) {
    return {
      success: false,
      stale: true,
      message: 'Bỏ qua tín hiệu kết thúc cũ vì bài đang phát đã thay đổi.'
    };
  }

  if (playbackState.status === 'paused') {
    return {
      success: false,
      paused: true,
      message: 'Auto Play tạm dừng vì playback đang ở trạng thái PAUSED.'
    };
  }

  if (playbackState.status !== 'playing') {
    return {
      success: false,
      stale: true,
      message: 'Playback hiện tại không ở trạng thái đang phát.'
    };
  }

  const availableSongs = songs.filter(song => String(song.id) !== currentId);
  if (availableSongs.length === 0) {
    syncAutoPlayModeWithSongCount();
    const stopped = stopPlayback();
    io.emit('playbackState', stopped);
    broadcastState();
    console.log('⏹ Auto Play dừng: không còn bài tiếp theo.');
    return {
      success: false,
      stopAutoPlay: true,
      message: 'Không còn bài hát tiếp theo.'
    };
  }

  const randomIndex = Math.floor(Math.random() * availableSongs.length);
  const nextSong = availableSongs[randomIndex];

  if (lastWinner && String(lastWinner.id) !== String(nextSong.id)) {
    await pool.query('DELETE FROM songs WHERE id = $1', [lastWinner.id]);
    songs = songs.filter(song => String(song.id) !== currentId);
    console.log(`🗑️ Auto Play xóa bài cũ #${currentId}`);
  }

  lastWinner = nextSong;
  syncAutoPlayModeWithSongCount();
  startPlayback(nextSong.id, 0);
  lastAction = null;

  io.emit('songPlayed', {
    song: nextSong,
    initiatorSocketId: initiatorSocketId || null,
    action: null,
    playback: getPlaybackState()
  });
  broadcastState();

  console.log(`🔀 Auto ngẫu nhiên → #${nextSong.id}`);
  return {
    success: true,
    song: nextSong,
    mode: autoPlayMode
  };
}

// ==================== API: AUTO PLAY NEXT ====================
// Giữ endpoint tương thích với các client cũ; client mới chuyển bài trực tiếp
// từ sự kiện playbackEnded đã được server xác thực.
app.post('/api/auto-play-next', async (req, res) => {
  const { socketId, expectedSongId, expectedVersion } = req.body;
  const auth = await requireTelegramAdmin(req, res);
  if (!auth.ok) return;

  if (!socketId || socketId !== autoPlayControllerSocketId ||
      !canUseAdminSocketForTelegram(socketId, auth.user.id)) {
    return res.status(403).json({
      success: false,
      message: 'Không phải thiết bị Admin đang điều khiển Auto Play.'
    });
  }

  try {
    const result = await enqueueGameMutation(() =>
      advanceRandomPlaybackInQueue(expectedSongId, expectedVersion, socketId)
    );
    res.json(result);
  } catch (error) {
    console.error('❌ Lỗi Auto Play Next:', error);
    res.status(500).json({
      success: false,
      message: 'Không thể phát bài tiếp theo.'
    });
  }
});

// ==================== API: PLAY ONE SONG ====================
// Chỉ Admin được phép phát bài hát thủ công.
app.post('/api/play-song', async (req, res) => {
  const { id, socketId } = req.body;

  if (!id) {
    return res.status(400).json({
      success: false,
      message: 'Thiếu ID bài hát!'
    });
  }

  const auth = await requireTelegramAdmin(req, res);
  if (!auth.ok) return;

  try {
    const result = await pool.query(`
      SELECT
        id,
        url,
        title,
        user_name AS user,
        telegram_id AS "telegramId",
        created_at
      FROM songs
      WHERE id = $1
    `, [id]);

    if (result.rowCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'Không tìm thấy bài hát!'
      });
    }

    const song = result.rows[0];

    const resultData = await enqueueGameMutation(async () => {
      if (isServerSpinInProgress()) {
        return {
          success: false,
          status: 409,
          code: 'SPIN_IN_PROGRESS',
          message: '🎡 Vòng quay đang quay, vui lòng chờ kết quả trước khi chọn bài khác!'
        };
      }

      // Sau khi chờ queue, bài đang phát có thể đã thay đổi.
      // Kiểm tra lại bản ghi để tránh phát một bài vừa bị xóa.
      const freshSongResult = await pool.query(`
        SELECT
          id,
          url,
          title,
          user_name AS user,
          telegram_id AS "telegramId",
          created_at
        FROM songs
        WHERE id = $1
      `, [id]);

      if (freshSongResult.rowCount === 0) {
        return {
          success: false,
          status: 404,
          message: 'Bài hát không còn tồn tại!'
        };
      }

      const freshSong = freshSongResult.rows[0];

      if (lastWinner && String(lastWinner.id) !== String(freshSong.id)) {
        await pool.query('DELETE FROM songs WHERE id = $1', [lastWinner.id]);
        songs = songs.filter(s => String(s.id) !== String(lastWinner.id));
        syncAutoPlayModeWithSongCount();
        console.log(`🗑️ Đã xóa bài đang phát #${lastWinner.id}`);
      }

      lastWinner = freshSong;
      startPlayback(freshSong.id, 0);
  
      const userName =
        [auth.user.first_name, auth.user.last_name]
          .filter(Boolean)
          .join(' ')
          .trim() || 'Người dùng';

      lastAction = { type: 'play', user: userName };

      io.emit('songPlayed', {
        song: freshSong,
        initiatorSocketId: isSocketOwnedByTelegramUser(socketId, auth.user.id) ? socketId : null,
        action: lastAction,
                playback: getPlaybackState()
      });

      broadcastState();

      console.log(`▶️ Phát bài hát #${freshSong.id}: ${freshSong.title || freshSong.url}`);

      return {
        success: true,
        song: freshSong
      };
    });

    if (resultData.status) return res.status(resultData.status).json(resultData);
    res.json(resultData);
  } catch (error) {
    console.error('❌ Lỗi phát bài hát:', error);
    res.status(500).json({
      success: false,
      message: 'Không thể phát bài hát!'
    });
  }
});

// ==================== API: SPIN ====================
app.post('/api/spin', async (req, res) => {
  const auth = await requireTelegramAdmin(req, res);
  if (!auth.ok) return;

  const { socketId } = req.body || {};
  const userName =
    [auth.user.first_name, auth.user.last_name]
      .filter(Boolean)
      .join(' ')
      .trim() || 'Người dùng';

  try {
    const initiatorSocketId = isSocketOwnedByTelegramUser(socketId, auth.user.id) ? socketId : null;
    const result = await enqueueGameMutation(() => performSpin(initiatorSocketId, userName));
    res.json(result);
  } catch (error) {
    console.error('❌ Lỗi Spin:', error);
    res.status(500).json({
      success: false,
      message: 'Không thể quay vòng quay!'
    });
  }
});

// ==================== API: TOGGLE FORM ====================
app.post('/api/toggle-form', async (req, res) => {
  const auth = await requireTelegramAdmin(req, res);
  if (!auth.ok) return;

  try {
    const result = await enqueueGameMutation(async () => {
      isFormOpen = !isFormOpen;

      // Countdown mở form giữ nguyên mốc thời gian đã xác nhận.
      // Nếu Admin đóng/mở thủ công trước khi hết giờ, thời gian còn lại
      // vẫn được giữ nguyên thay vì tạo lại một phiên countdown mới.
      broadcastState();
      return { success: true, isFormOpen };
    });

    res.json(result);
  } catch (error) {
    console.error('❌ Lỗi toggle form:', error);
    res.status(500).json({
      success: false,
      message: 'Không thể thay đổi trạng thái form!'
    });
  }
});

// ==================== API: RESET ====================
app.post('/api/reset', async (req, res) => {
  const auth = await requireTelegramAdmin(req, res);
  if (!auth.ok) return;

  try {
    const result = await enqueueGameMutation(async () => {
      await pool.query('DELETE FROM songs');

      songs = [];
      lastWinner = null;
      clearServerSpinLock();
      stopPlayback();
      lastAction = null;
  
      // Reset về trạng thái danh sách trống: không tự động chuyển bài.
      syncAutoPlayModeWithSongCount();
      broadcastState();

      console.log('🧹 Đã xóa toàn bộ bài hát khỏi PostgreSQL');
      return { success: true };
    });

    res.json(result);
  } catch (error) {
    console.error('❌ Lỗi reset PostgreSQL:', error);
    res.status(500).json({
      success: false,
      message: 'Không thể xóa danh sách bài hát!'
    });
  }
});

// ==================== API: DELETE ONE SONG ====================
app.post('/api/delete-song', async (req, res) => {
  const auth = await requireTelegramAdmin(req, res);
  if (!auth.ok) return;

  const { id } = req.body;

  if (!id) {
    return res.status(400).json({
      success: false,
      message: 'Thiếu ID bài hát!'
    });
  }

  try {
    const result = await enqueueGameMutation(async () => {
      if (isServerSpinInProgress()) {
        return {
          success: false,
          status: 409,
          code: 'SPIN_IN_PROGRESS',
          message: '🎡 Vòng quay đang quay, vui lòng chờ kết quả trước khi xóa bài!'
        };
      }

      const blockResult = await blockSongAndRemove(id, 'manual_delete');

      if (!blockResult) {
        return {
          success: false,
          status: 404,
          message: 'Không tìm thấy bài hát!'
        };
      }

      // Nếu xóa chính bài đang phát, xóa luôn trạng thái current winner.
      if (lastWinner && String(lastWinner.id) === String(id)) {
        lastWinner = null;
        stopPlayback();
        lastAction = null;
          }

      broadcastState();

      console.log(`🗑️ Admin đã xóa bài hát #${id} và đưa vào blacklist`);

      return {
        success: true,
        message: 'Đã xóa bài hát và đưa vào blacklist!'
      };
    });

    if (result.status) return res.status(result.status).json(result);
    res.json(result);
  } catch (error) {
    console.error('❌ Lỗi xóa bài hát:', error);
    res.status(500).json({
      success: false,
      message: 'Không thể xóa bài hát!'
    });
  }
});


// ==================== API: UNBLOCK ONE SONG ====================
app.post('/api/unblock-song', async (req, res) => {
  const auth = await requireTelegramAdmin(req, res);
  if (!auth.ok) return;

  const { id } = req.body || {};
  const normalizedId = Number.parseInt(id, 10);

  if (!Number.isInteger(normalizedId) || normalizedId <= 0) {
    return res.status(400).json({
      success: false,
      message: 'ID blacklist không hợp lệ!'
    });
  }

  try {
    const result = await enqueueGameMutation(async () => {
      const deleteResult = await pool.query(`
        DELETE FROM blocked_songs
        WHERE id = $1
        RETURNING
          id,
          video_id AS "videoId",
          url,
          title,
          user_name AS user,
          telegram_id AS "telegramId",
          blocked_reason AS "blockedReason",
          blocked_at AS "blockedAt"
      `, [normalizedId]);

      if (deleteResult.rowCount === 0) {
        return {
          success: false,
          status: 404,
          message: 'Không tìm thấy bài hát trong blacklist!'
        };
      }

      const unblockedSong = deleteResult.rows[0];

      blockedSongs = blockedSongs.filter(
        item => String(item.id) !== String(normalizedId)
      );

      // Gỡ chặn KHÔNG tự động đưa bài hát trở lại danh sách songs.
      broadcastState();

      console.log(
        `🔓 Admin đã gỡ chặn bài hát #${normalizedId}: ${unblockedSong.title || unblockedSong.url}`
      );

      return {
        success: true,
        message: 'Đã gỡ chặn bài hát! Hãy gửi lại link nếu muốn thêm bài này.',
        song: unblockedSong
      };
    });

    if (result.status) return res.status(result.status).json(result);
    return res.json(result);
  } catch (error) {
    console.error('❌ Lỗi gỡ chặn bài hát:', error);
    return res.status(500).json({
      success: false,
      message: 'Không thể gỡ chặn bài hát!'
    });
  }
});


// ==================== SOCKET.IO ====================
// Kiểm tra quyền dựa trên trạng thái xác thực của chính socket.
// Không chỉ dựa vào socket.isAdmin để tránh trạng thái cũ sau re-auth.
function isAuthenticatedSocketAdmin(socket) {
  return socket?.authenticated === true && socket?.isAdmin === true;
}

function isSocketOwnedByTelegramUser(socketId, telegramId) {
  if (!socketId || telegramId == null) return false;
  const socket = io.sockets.sockets.get(socketId);
  const authState = socketAuth.get(socketId);
  return Boolean(
    socket &&
    socket.authenticated === true &&
    socket.isAdmin === true &&
    String(socketAuth.get(socketId)?.telegramId) === String(telegramId) &&
    String(authState?.telegramId) === String(telegramId)
  );
}

// Gửi state hiện tại cho 1 socket (dùng sau khi xác thực hoặc cho view-only).
function sendInitialState(socket) {
  socket.emit('stateUpdate', {
    isFormOpen,
    songs,
    lastWinner,
    lastAction,
    autoPlayMode,
    controllerSocketId: autoPlayControllerSocketId,
    blockedSongs,
    playback: getPlaybackState(),
    volume: getGlobalVolume(),
    volumeVersion: globalVolumeVersion,
    online: getOnlineSummary()
  });

  socket.emit('volumeState', {
    volume: getGlobalVolume(),
    version: globalVolumeVersion
  });

  socket.emit('autoPlayMode', {
    mode: autoPlayMode,
    controllerSocketId: autoPlayControllerSocketId
  });
}

// ==================== PET BUMPER ARENA (ĐẤU TRƯỜNG ĐẨY VÒNG PIXEL) ====================
const BUMPER_ARENA_ROOM = 'bumper:arena';
const BUMPER_ARENA_SIZE = 600;
const BUMPER_ARENA_CENTER = 300;
const BUMPER_BASE_RADIUS = 235;
const BUMPER_MIN_RADIUS = 118;
const BUMPER_MATCH_DURATION_MS = 90000;
const BUMPER_PET_RADIUS = 20;
const BUMPER_PUDDLES = [
  { x: 242, y: 242, r: 24 },
  { x: 358, y: 242, r: 24 },
  { x: 242, y: 358, r: 24 },
  { x: 358, y: 358, r: 24 },
];
const BUMPER_PET_TRAITS = {
  lucky_cat: { dashCdMs: 1550, dashForce: 430, mass: 1.0, label: 'Nhanh nhẹn (Dash 1.55s)' },
  banana_cat: { dashCdMs: 1550, dashForce: 430, mass: 1.0, label: 'Nhanh nhẹn (Dash 1.55s)' },
  corgi: { dashCdMs: 1550, dashForce: 435, mass: 1.02, label: 'Lanh lợi (Dash 1.55s)' },
  wukong_monkey: { dashCdMs: 1850, dashForce: 495, mass: 1.12, label: 'Thiết Bảng (+15% lực húc)' },
  axolotl: { dashCdMs: 1800, dashForce: 440, mass: 1.06, mudImmune: true, label: 'Thủy sinh (Không trượt bùn)' },
  crocodile: { dashCdMs: 1850, dashForce: 455, mass: 1.12, mudImmune: true, label: 'Đầm lầy (Không trượt bùn)' },
  blue_bird: { dashCdMs: 1750, dashForce: 425, mass: 0.96, edgeSaveCdMs: 12000, label: 'Đôi cánh (Cứu mép 12s)' },
};

const bumperArenaState = {
  phase: 'lobby', // 'lobby' | 'countdown' | 'playing' | 'finished'
  hostId: null,
  entryBet: 0,
  pot: 0,
  arenaRadius: BUMPER_BASE_RADIUS,
  countdownEndAt: 0,
  matchStartAt: 0,
  matchEndAt: 0,
  players: new Map(), // id -> playerObj
  lastResult: null,
  tickTimer: null,
  phaseTimer: null,
};

function getBumperSocketAuth(socket) {
  if (!socket || socket.authenticated !== true || !socket.telegramId) {
    socket?.emit('baucua:error', { message: 'Vui lòng mở trong Telegram Mini App để tham gia!' });
    return null;
  }
  const tid = String(socket.telegramId);
  const authInfo = socketAuth.get(socket.id);
  const onlineInfo = onlineUsers.get(tid);
  const name = (authInfo?.name || onlineInfo?.name || 'Người chơi').trim() || 'Người chơi';
  return { telegramId: tid, name };
}

function createBumperPlayer({ id, name, petId, isBot = false, ready = false }) {
  const pet = PET_CATALOG_MAP.get(petId) || PET_CATALOG[0];
  return {
    id: String(id),
    name: String(name || 'Người chơi').slice(0, 24),
    petId: pet.id,
    petName: pet.name,
    spriteUrl: pet.spriteUrl,
    spriteRows: pet.spriteRows || 6,
    isBot: Boolean(isBot),
    ready: Boolean(ready),
    x: BUMPER_ARENA_CENTER,
    y: BUMPER_ARENA_CENTER,
    vx: 0,
    vy: 0,
    dirX: 1,
    inputX: 0,
    inputY: 0,
    alive: true,
    koCount: 0,
    lastHitById: null,
    lastHitAt: 0,
    dashUntil: 0,
    dashCdUntil: 0,
    stunUntil: 0,
    edgeSaveCdUntil: 0,
    eliminatedAt: 0,
  };
}

function getBumperPublicState() {
  const now = Date.now();
  const players = Array.from(bumperArenaState.players.values()).map((p) => ({
    id: p.id,
    name: p.name,
    petId: p.petId,
    petName: p.petName,
    spriteUrl: p.spriteUrl,
    spriteRows: p.spriteRows,
    isBot: p.isBot,
    ready: p.ready,
    x: Math.round(p.x * 10) / 10,
    y: Math.round(p.y * 10) / 10,
    vx: Math.round(p.vx),
    vy: Math.round(p.vy),
    dirX: p.dirX,
    alive: p.alive,
    lives: Number(p.lives ?? 3),
    koCount: p.koCount,
    dashing: now < p.dashUntil,
    stunned: now < p.stunUntil,
    dashReadyInMs: Math.max(0, p.dashCdUntil - now),
    speedBuff: now < (p.speedUntil || 0),
    powerBuff: now < (p.powerUntil || 0),
    cdBuff: now < (p.cdUntil || 0),
    slowed: now < (p.slowUntil || 0),
    skillAmmo: Number(p.skillAmmo || 0),
  }));
  return {
    phase: bumperArenaState.phase,
    hostId: bumperArenaState.hostId,
    entryBet: bumperArenaState.entryBet,
    pot: bumperArenaState.pot,
    arenaRadius: Math.round(bumperArenaState.arenaRadius),
    countdownMs: Math.max(0, bumperArenaState.countdownEndAt - now),
    remainingMs: bumperArenaState.phase === 'playing' ? Math.max(0, bumperArenaState.matchEndAt - now) : 0,
    puddles: BUMPER_PUDDLES,
    traits: BUMPER_PET_TRAITS,
    buffs: Array.isArray(bumperArenaState.buffs) ? bumperArenaState.buffs : [],
    projectiles: Array.isArray(bumperArenaState.projectiles) ? bumperArenaState.projectiles.map((pr) => ({
      id: pr.id, ownerId: pr.ownerId, x: Math.round(pr.x), y: Math.round(pr.y), vx: Math.round(pr.vx), vy: Math.round(pr.vy)
    })) : [],
    spectators: bumperArenaState.spectators
      ? Array.from(bumperArenaState.spectators.values()).filter((s) => !bumperArenaState.players.has(String(s.id)))
      : [],
    players,
    lastResult: bumperArenaState.lastResult,
  };
}

function broadcastBumperState() {
  io.to(BUMPER_ARENA_ROOM).emit('bumper:state', getBumperPublicState());
}

function removeBumperPlayer(id) {
  const tid = String(id);
  const p = bumperArenaState.players.get(tid);
  if (!p) return;
  if (bumperArenaState.phase === 'playing') {
    p.alive = false;
    p.eliminatedAt = Date.now();
  } else {
    bumperArenaState.players.delete(tid);
  }
  if (bumperArenaState.hostId === tid) {
    const nextHuman = Array.from(bumperArenaState.players.values()).find((x) => !x.isBot);
    bumperArenaState.hostId = nextHuman ? nextHuman.id : null;
  }
  broadcastBumperState();
}

function triggerBumperDash(p, now) {
  if (!p || !p.alive || now < p.stunUntil || now < p.dashCdUntil) return false;
  const trait = BUMPER_PET_TRAITS[p.petId] || BUMPER_PET_TRAITS.lucky_cat;
  let dx = p.inputX;
  let dy = p.inputY;
  const len = Math.hypot(dx, dy);
  if (len > 0.08) {
    dx /= len;
    dy /= len;
  } else {
    dx = p.dirX >= 0 ? 1 : -1;
    dy = 0;
  }
  p.vx = dx * trait.dashForce;
  p.vy = dy * trait.dashForce;
  if (Math.abs(dx) > 0.05) p.dirX = dx >= 0 ? 1 : -1;
  p.dashUntil = now + 260;
  const cdFactor = now < (p.cdUntil || 0) ? 0.5 : 1;
  p.dashCdUntil = now + Math.round(trait.dashCdMs * cdFactor);
  return true;
}

function triggerBumperSkillshot(p, now, aimX = null, aimY = null) {
  if (!p || !p.alive || now < p.stunUntil || !(Number(p.skillAmmo) > 0)) return false;
  let dx = Number.isFinite(Number(aimX)) ? Number(aimX) : p.inputX;
  let dy = Number.isFinite(Number(aimY)) ? Number(aimY) : p.inputY;
  const len = Math.hypot(dx, dy);
  if (len > 0.08) {
    dx /= len;
    dy /= len;
  } else {
    dx = p.dirX >= 0 ? 1 : -1;
    dy = 0;
  }
  p.skillAmmo = Math.max(0, Number(p.skillAmmo || 0) - 1);
  if (!Array.isArray(bumperArenaState.projectiles)) bumperArenaState.projectiles = [];
  bumperArenaState.nextEntityId = (bumperArenaState.nextEntityId || 1) + 1;
  bumperArenaState.projectiles.push({
    id: bumperArenaState.nextEntityId,
    ownerId: p.id,
    x: p.x + dx * 26,
    y: p.y + dy * 26,
    vx: dx * 380,
    vy: dy * 380,
  });
  return true;
}

async function startBumperMatch(socket, requesterId) {
  if (bumperArenaState.phase !== 'lobby') {
    return socket.emit('baucua:error', { message: 'Ván đấu chưa kết thúc.' });
  }
  if (bumperArenaState.hostId && bumperArenaState.hostId !== requesterId) {
    return socket.emit('baucua:error', { message: 'Chỉ chủ bàn mới được bấm Bắt đầu.' });
  }
  const allPlayers = Array.from(bumperArenaState.players.values());
  if (allPlayers.length < 2) {
    return socket.emit('baucua:error', { message: 'Cần ít nhất 2 đấu thủ (bạn có thể bấm Thêm Bot để đấu thử)!' });
  }
  const notReady = allPlayers.filter((p) => !p.isBot && p.id !== bumperArenaState.hostId && !p.ready);
  if (notReady.length > 0) {
    return socket.emit('baucua:error', { message: 'Vẫn còn người chơi chưa bấm Sẵn sàng!' });
  }

  const humans = allPlayers.filter((p) => !p.isBot);
  const bet = Math.max(0, Number(bumperArenaState.entryBet) || 0);
  let pot = 0;

  if (bet > 0 && humans.length > 0) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const hp of humans) {
        await ensureGameWallet(hp.id, client);
        const upd = await client.query(
          'UPDATE game_wallets SET balance = balance - $2, updated_at = NOW() WHERE telegram_id = $1 AND balance >= $2 RETURNING balance, matches_won',
          [hp.id, bet]
        );
        if (!upd.rows.length) {
          throw new Error(`INSUFFICIENT:${hp.name}`);
        }
        pot += bet;
        io.to(`myplaylist:${hp.id}`).emit('baucua:wallet', {
          telegramId: hp.id,
          balance: Number(upd.rows[0].balance),
          matchesWon: Number(upd.rows[0].matches_won || 0),
        });
      }
      await client.query('COMMIT');
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      const msg = String(err.message || '');
      if (msg.startsWith('INSUFFICIENT:')) {
        return socket.emit('baucua:error', { message: `${msg.slice(13)} không đủ ${bet} Xu để vào đấu trường!` });
      }
      console.error('❌ Bumper Arena start bet error:', err);
      return socket.emit('baucua:error', { message: 'Không thể trừ Xu vào đấu trường.' });
    } finally {
      client.release();
    }
  }

  bumperArenaState.pot = pot;
  bumperArenaState.arenaRadius = BUMPER_BASE_RADIUS;
  bumperArenaState.lastResult = null;
  const n = allPlayers.length;
  allPlayers.forEach((p, idx) => {
    const angle = (idx / n) * Math.PI * 2;
    const spawnR = 135;
    p.x = BUMPER_ARENA_CENTER + Math.cos(angle) * spawnR;
    p.y = BUMPER_ARENA_CENTER + Math.sin(angle) * spawnR;
    p.vx = 0;
    p.vy = 0;
    p.inputX = 0;
    p.inputY = 0;
    p.dirX = p.x <= BUMPER_ARENA_CENTER ? 1 : -1;
    p.alive = true;
    p.koCount = 0;
    p.lastHitById = null;
    p.lastHitAt = 0;
    p.dashUntil = 0;
    p.dashCdUntil = 0;
    p.stunUntil = 0;
    p.edgeSaveCdUntil = 0;
    p.eliminatedAt = 0;
  });

  bumperArenaState.phase = 'countdown';
  bumperArenaState.countdownEndAt = Date.now() + 3000;
  broadcastBumperState();

  clearTimeout(bumperArenaState.phaseTimer);
  bumperArenaState.phaseTimer = setTimeout(() => {
    bumperArenaState.phase = 'playing';
    bumperArenaState.matchStartAt = Date.now();
    bumperArenaState.matchEndAt = bumperArenaState.matchStartAt + BUMPER_MATCH_DURATION_MS;
    bumperArenaState.buffs = [];
    bumperArenaState.projectiles = [];
    bumperArenaState.nextBuffSpawnAt = bumperArenaState.matchStartAt + 4500;
    for (const pl of bumperArenaState.players.values()) {
      pl.lives = 3;
      pl.inputX = 0;
      pl.inputY = 0;
      pl.vx = 0;
      pl.vy = 0;
      pl.speedUntil = 0;
      pl.powerUntil = 0;
      pl.cdUntil = 0;
      pl.slowUntil = 0;
      pl.skillAmmo = 0;
    }
    broadcastBumperState();
    clearInterval(bumperArenaState.tickTimer);
    bumperArenaState.tickTimer = setInterval(stepBumperPhysics, 50);
  }, 3000);
}

function stepBumperPhysics() {
  if (bumperArenaState.phase !== 'playing') {
    clearInterval(bumperArenaState.tickTimer);
    return;
  }
  const now = Date.now();
  const dt = 0.033;
  const elapsed = Math.max(0, now - bumperArenaState.matchStartAt);
  const progress = Math.min(1, elapsed / BUMPER_MATCH_DURATION_MS);
  bumperArenaState.arenaRadius = BUMPER_BASE_RADIUS - (BUMPER_BASE_RADIUS - BUMPER_MIN_RADIUS) * progress;

  const players = Array.from(bumperArenaState.players.values());
  const aliveList = players.filter((p) => p.alive);

  // Rơi Buff ngẫu nhiên luôn ở chính giữa trung tâm bản đồ (tối đa 1 buff tại bệ trung tâm)
  if (!Array.isArray(bumperArenaState.buffs)) bumperArenaState.buffs = [];
  if (!Array.isArray(bumperArenaState.projectiles)) bumperArenaState.projectiles = [];
  if (bumperArenaState.buffs.length === 0 && now >= (bumperArenaState.nextBuffSpawnAt || 0)) {
    const types = ['speed', 'power', 'cooldown', 'skillshot', 'heal'];
    const type = types[Math.floor(Math.random() * types.length)];
    bumperArenaState.nextEntityId = (bumperArenaState.nextEntityId || 1) + 1;
    bumperArenaState.buffs.push({
      id: bumperArenaState.nextEntityId,
      type,
      x: BUMPER_ARENA_CENTER,
      y: BUMPER_ARENA_CENTER,
    });
    bumperArenaState.nextBuffSpawnAt = now + 6000;
  }

  // Bot AI + movement integration
  for (const p of aliveList) {
    const trait = BUMPER_PET_TRAITS[p.petId] || BUMPER_PET_TRAITS.lucky_cat;
    if (p.isBot && now >= p.stunUntil) {
      const distCenter = Math.hypot(p.x - BUMPER_ARENA_CENTER, p.y - BUMPER_ARENA_CENTER);
      if (distCenter > bumperArenaState.arenaRadius - 42) {
        const toCenterX = (BUMPER_ARENA_CENTER - p.x) / (distCenter || 1);
        const toCenterY = (BUMPER_ARENA_CENTER - p.y) / (distCenter || 1);
        p.inputX = toCenterX;
        p.inputY = toCenterY;
      } else {
        let nearest = null;
        let minD = Infinity;
        for (const other of aliveList) {
          if (other.id === p.id) continue;
          const d = Math.hypot(other.x - p.x, other.y - p.y);
          if (d < minD) { minD = d; nearest = other; }
        }
        if (nearest) {
          p.inputX = (nearest.x - p.x) / (minD || 1);
          p.inputY = (nearest.y - p.y) / (minD || 1);
          if (minD < 105 && Math.random() < 0.14) {
            triggerBumperDash(p, now);
          }
        }
      }
    }

    if (now >= p.stunUntil && now >= p.dashUntil) {
      const ilen = Math.hypot(p.inputX, p.inputY);
      if (ilen > 0.05) {
        const accel = 1350;
        const nx = p.inputX / ilen;
        const ny = p.inputY / ilen;
        p.vx += nx * accel * dt;
        p.vy += ny * accel * dt;
        if (Math.abs(nx) > 0.08) p.dirX = nx >= 0 ? 1 : -1;
      }
    }

    const inPuddle = !trait.mudImmune && BUMPER_PUDDLES.some((pd) => Math.hypot(p.x - pd.x, p.y - pd.y) < pd.r);
    const friction = now < p.dashUntil ? 0.94 : (inPuddle ? 0.92 : 0.72);
    p.vx *= friction;
    p.vy *= friction;

    const speedMult = (now < (p.speedUntil || 0) ? 1.35 : 1) * (now < (p.slowUntil || 0) ? 0.52 : 1);
    const maxV = now < p.dashUntil ? 520 : Math.round(210 * speedMult);
    const spd = Math.hypot(p.vx, p.vy);
    if (spd > maxV && now >= p.stunUntil) {
      p.vx = (p.vx / spd) * maxV;
      p.vy = (p.vy / spd) * maxV;
    }

    p.x += p.vx * dt;
    p.y += p.vy * dt;

    // Kiểm tra nhặt Buff
    for (let bi = bumperArenaState.buffs.length - 1; bi >= 0; bi--) {
      const bf = bumperArenaState.buffs[bi];
      if (Math.hypot(p.x - bf.x, p.y - bf.y) < 34) {
        if (bf.type === 'speed') p.speedUntil = now + 6000;
        else if (bf.type === 'power') p.powerUntil = now + 7000;
        else if (bf.type === 'cooldown') p.cdUntil = now + 8000;
        else if (bf.type === 'skillshot') p.skillAmmo = Math.min(2, Number(p.skillAmmo || 0) + 1);
        else if (bf.type === 'heal') p.lives = Math.min(3, Number(p.lives ?? 3) + 1);
        bumperArenaState.buffs.splice(bi, 1);
        bumperArenaState.nextBuffSpawnAt = now + 6000;
      }
    }
  }

  // Cập nhật đạn kỹ năng định hướng (Skillshot): trúng -> làm chậm đối thủ 3.5s, trượt -> tự bị làm chậm 2.5s
  for (let pi = bumperArenaState.projectiles.length - 1; pi >= 0; pi--) {
    const pr = bumperArenaState.projectiles[pi];
    pr.x += pr.vx * dt;
    pr.y += pr.vy * dt;
    let hit = false;
    for (const target of aliveList) {
      if (target.id === pr.ownerId) continue;
      if (Math.hypot(target.x - pr.x, target.y - pr.y) < 28) {
        target.slowUntil = now + 3500;
        target.vx += pr.vx * 0.35;
        target.vy += pr.vy * 0.35;
        io.to(BUMPER_ARENA_ROOM).emit('bumper:event', { type: 'icehit', x: pr.x, y: pr.y });
        hit = true;
        break;
      }
    }
    if (hit) {
      bumperArenaState.projectiles.splice(pi, 1);
      continue;
    }
    if (Math.hypot(pr.x - BUMPER_ARENA_CENTER, pr.y - BUMPER_ARENA_CENTER) > bumperArenaState.arenaRadius + 16) {
      const shooter = bumperArenaState.players.get(pr.ownerId);
      if (shooter && shooter.alive) {
        shooter.slowUntil = now + 2500;
      }
      bumperArenaState.projectiles.splice(pi, 1);
    }
  }

  // Pairwise elastic + dash knockback collision
  for (let i = 0; i < aliveList.length; i++) {
    for (let j = i + 1; j < aliveList.length; j++) {
      const a = aliveList[i];
      const b = aliveList[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const minDist = BUMPER_PET_RADIUS * 2;
      if (dist < minDist) {
        const nx = dist > 0.01 ? dx / dist : 1;
        const ny = dist > 0.01 ? dy / dist : 0;
        const overlap = (minDist - dist) * 0.5 + 0.5;
        a.x -= nx * overlap;
        a.y -= ny * overlap;
        b.x += nx * overlap;
        b.y += ny * overlap;

        const aDash = now < a.dashUntil;
        const bDash = now < b.dashUntil;
        const ta = BUMPER_PET_TRAITS[a.petId] || BUMPER_PET_TRAITS.lucky_cat;
        const tb = BUMPER_PET_TRAITS[b.petId] || BUMPER_PET_TRAITS.lucky_cat;

        if (aDash && !bDash) {
          const powerMult = now < (a.powerUntil || 0) ? 1.45 : 1;
          const knock = 440 * (ta.mass / tb.mass) * powerMult;
          b.vx = nx * knock;
          b.vy = ny * knock;
          b.stunUntil = now + 520;
          b.lastHitById = a.id;
          b.lastHitAt = now;
          a.vx *= -0.25;
          a.vy *= -0.25;
        } else if (bDash && !aDash) {
          const powerMult = now < (b.powerUntil || 0) ? 1.45 : 1;
          const knock = 440 * (tb.mass / ta.mass) * powerMult;
          a.vx = -nx * knock;
          a.vy = -ny * knock;
          a.stunUntil = now + 520;
          a.lastHitById = b.id;
          a.lastHitAt = now;
          b.vx *= -0.25;
          b.vy *= -0.25;
        } else {
          const bothDash = aDash && bDash;
          const bounce = bothDash ? 290 : 195;
          a.vx -= nx * bounce;
          a.vy -= ny * bounce;
          b.vx += nx * bounce;
          b.vy += ny * bounce;
          a.lastHitById = b.id;
          a.lastHitAt = now;
          b.lastHitById = a.id;
          b.lastHitAt = now;
          if (bothDash) {
            io.to(BUMPER_ARENA_ROOM).emit('bumper:event', {
              type: 'clash',
              x: Math.round((a.x + b.x) / 2),
              y: Math.round((a.y + b.y) / 2),
            });
          }
        }
      }
    }
  }

  // Ring-out & Blue Bird edge save check
  for (const p of aliveList) {
    const distCenter = Math.hypot(p.x - BUMPER_ARENA_CENTER, p.y - BUMPER_ARENA_CENTER);
    const trait = BUMPER_PET_TRAITS[p.petId] || BUMPER_PET_TRAITS.lucky_cat;
    if (distCenter > bumperArenaState.arenaRadius && trait.edgeSaveCdMs && now >= p.edgeSaveCdUntil) {
      const toCenterX = (BUMPER_ARENA_CENTER - p.x) / (distCenter || 1);
      const toCenterY = (BUMPER_ARENA_CENTER - p.y) / (distCenter || 1);
      p.vx = toCenterX * 290;
      p.vy = toCenterY * 290;
      p.x = BUMPER_ARENA_CENTER - toCenterX * (bumperArenaState.arenaRadius - 12);
      p.y = BUMPER_ARENA_CENTER - toCenterY * (bumperArenaState.arenaRadius - 12);
      p.edgeSaveCdUntil = now + trait.edgeSaveCdMs;
      io.to(BUMPER_ARENA_ROOM).emit('bumper:event', { type: 'save', name: p.name });
      continue;
    }
    if (distCenter > bumperArenaState.arenaRadius + 6) {
      p.lives = Math.max(0, Number(p.lives ?? 3) - 1);
      let killerName = null;
      if (p.lastHitById && now - p.lastHitAt < 4500) {
        const killer = bumperArenaState.players.get(p.lastHitById);
        if (killer) {
          if (p.lives <= 0) killer.koCount += 1;
          killerName = killer.name;
        }
      }
      if (p.lives > 0) {
        // Còn mạng -> hồi sinh an toàn gần trung tâm sàn đấu
        const ang = Math.random() * Math.PI * 2;
        const spawnR = Math.min(68, Math.max(20, bumperArenaState.arenaRadius * 0.4));
        p.x = BUMPER_ARENA_CENTER + Math.cos(ang) * spawnR;
        p.y = BUMPER_ARENA_CENTER + Math.sin(ang) * spawnR;
        p.vx = 0;
        p.vy = 0;
        p.inputX = 0;
        p.inputY = 0;
        p.stunUntil = 0;
        p.dashUntil = 0;
        io.to(BUMPER_ARENA_ROOM).emit('bumper:event', { type: 'ringout', name: p.name, byName: killerName, livesLeft: p.lives });
      } else {
        p.alive = false;
        p.eliminatedAt = now;
        io.to(BUMPER_ARENA_ROOM).emit('bumper:event', { type: 'ringout', name: p.name, byName: killerName, livesLeft: 0 });
      }
    }
  }

  const remaining = players.filter((p) => p.alive);
  if (remaining.length <= 1 || now >= bumperArenaState.matchEndAt) {
    finishBumperMatch().catch((err) => console.error('❌ finishBumperMatch error:', err));
  } else {
    broadcastBumperState();
  }
}

// ==================== GHÉT NHAU NÉM DÉP (1v1 / BOT PIXEL ART) ====================
const NEMDEP_ROOM = 'nemdep:arena';
const NEMDEP_W = 800;
const NEMDEP_H = 450;
const NEMDEP_GROUND_Y = 408;
const NEMDEP_FENCE_X = 400;
const NEMDEP_FENCE_TOP_Y = 238;
const NEMDEP_FENCE_HALF_W = 14;
const NEMDEP_GRAVITY = 560;
const NEMDEP_SLOTS_X = [135, 665];
const NEMDEP_TURN_MS = 18000;
const NEMDEP_ALLOWED_BETS = new Set([0, 100, 300, 500]);

const nemDepRoom = {
  phase: 'lobby', // lobby | playing | finished
  players: [null, null], // [left, right]
  spectators: new Map(),
  entryBet: 0,
  pot: 0,
  turnIndex: 0,
  turnEndsAt: 0,
  wind: 0, // -5 .. +5
  throwLocked: false,
  turnTimer: null,
  botTimer: null,
  resolveTimer: null,
  chatMessages: [],
  nextChatId: 1,
  lastWinner: null,
};

function clearNemDepTimers() {
  if (nemDepRoom.turnTimer) { clearTimeout(nemDepRoom.turnTimer); nemDepRoom.turnTimer = null; }
  if (nemDepRoom.botTimer) { clearTimeout(nemDepRoom.botTimer); nemDepRoom.botTimer = null; }
  if (nemDepRoom.resolveTimer) { clearTimeout(nemDepRoom.resolveTimer); nemDepRoom.resolveTimer = null; }
}

function getNemDepPublicState() {
  const now = Date.now();
  const playerIds = new Set(nemDepRoom.players.filter(Boolean).map((p) => String(p.id)));
  return {
    phase: nemDepRoom.phase,
    entryBet: nemDepRoom.entryBet,
    pot: nemDepRoom.pot,
    turnIndex: nemDepRoom.turnIndex,
    turnRemainingMs: nemDepRoom.phase === 'playing' ? Math.max(0, nemDepRoom.turnEndsAt - now) : 0,
    wind: nemDepRoom.wind,
    throwLocked: nemDepRoom.throwLocked,
    players: nemDepRoom.players.map((p) => p ? {
      id: p.id,
      name: p.name,
      petId: p.petId,
      petName: p.petName,
      spriteUrl: p.spriteUrl,
      spriteRows: p.spriteRows,
      isBot: p.isBot,
      hp: p.hp,
      maxHp: 200,
      doubleLeft: p.doubleLeft,
      goldLeft: p.goldLeft,
    } : null),
    spectators: Array.from(nemDepRoom.spectators.values()).filter((s) => !playerIds.has(String(s.id))),
    chatMessages: nemDepRoom.chatMessages.slice(-25),
    lastWinner: nemDepRoom.lastWinner,
  };
}

function broadcastNemDepState() {
  io.to(NEMDEP_ROOM).emit('nemdep:state', getNemDepPublicState());
}

function randomNemDepWind() {
  return Math.floor(Math.random() * 11) - 5; // -5 .. +5
}

function simulateNemDepShot(shooterIdx, vx, vy, wind, isGold) {
  const startX = NEMDEP_SLOTS_X[shooterIdx];
  const startY = NEMDEP_GROUND_Y - 46;
  const targetIdx = shooterIdx === 0 ? 1 : 0;
  const targetX = NEMDEP_SLOTS_X[targetIdx];
  const headY = NEMDEP_GROUND_Y - 56;
  const bodyY = NEMDEP_GROUND_Y - 26;

  let x = startX;
  let y = startY;
  let cvx = vx;
  let cvy = vy;
  const windAccel = wind * 26;
  const dt = 0.016;

  for (let step = 0; step < 320; step++) {
    cvx += windAccel * dt;
    cvy += NEMDEP_GRAVITY * dt;
    x += cvx * dt;
    y += cvy * dt;

    if (Math.abs(x - NEMDEP_FENCE_X) < NEMDEP_FENCE_HALF_W && y > NEMDEP_FENCE_TOP_Y && y < NEMDEP_GROUND_Y) {
      return { vx, vy, wind, hitType: 'fence', hitX: Math.round(x), hitY: Math.round(y), damage: 0, isGold };
    }
    if (Math.hypot(x - targetX, y - headY) < 23) {
      return { vx, vy, wind, hitType: 'headshot', hitX: Math.round(x), hitY: Math.round(y), damage: isGold ? 60 : 40, isGold };
    }
    if (Math.hypot(x - targetX, y - bodyY) < 31) {
      return { vx, vy, wind, hitType: 'body', hitX: Math.round(x), hitY: Math.round(y), damage: isGold ? 38 : 25, isGold };
    }
    if (y >= NEMDEP_GROUND_Y || x < -40 || x > NEMDEP_W + 40) {
      return { vx, vy, wind, hitType: 'miss', hitX: Math.round(x), hitY: Math.min(NEMDEP_GROUND_Y, Math.round(y)), damage: 0, isGold };
    }
  }
  return { vx, vy, wind, hitType: 'miss', hitX: Math.round(x), hitY: NEMDEP_GROUND_Y, damage: 0, isGold };
}

function scheduleNemDepTurn() {
  clearNemDepTimers();
  if (nemDepRoom.phase !== 'playing') return;
  nemDepRoom.throwLocked = false;
  nemDepRoom.turnEndsAt = Date.now() + NEMDEP_TURN_MS;
  broadcastNemDepState();

  const cur = nemDepRoom.players[nemDepRoom.turnIndex];
  if (cur?.isBot) {
    nemDepRoom.botTimer = setTimeout(() => {
      if (nemDepRoom.phase !== 'playing' || nemDepRoom.throwLocked) return;
      const dir = nemDepRoom.turnIndex === 0 ? 1 : -1;
      const dist = Math.abs(NEMDEP_SLOTS_X[1] - NEMDEP_SLOTS_X[0]);
      const flightT = 1.45;
      const idealVx = (dir * dist - 0.5 * (nemDepRoom.wind * 26) * flightT * flightT) / flightT;
      const idealVy = -0.5 * NEMDEP_GRAVITY * flightT;
      const jitterX = (Math.random() - 0.5) * 85;
      const jitterY = (Math.random() - 0.5) * 55;
      const useSkill = cur.goldLeft > 0 && Math.random() < 0.25 ? 'gold'
        : (cur.doubleLeft > 0 && Math.random() < 0.25 ? 'double' : null);
      executeNemDepThrow(nemDepRoom.turnIndex, idealVx + jitterX, idealVy + jitterY, useSkill);
    }, 1500);
  }

  nemDepRoom.turnTimer = setTimeout(() => {
    if (nemDepRoom.phase !== 'playing' || nemDepRoom.throwLocked) return;
    nemDepRoom.turnIndex = nemDepRoom.turnIndex === 0 ? 1 : 0;
    nemDepRoom.wind = randomNemDepWind();
    scheduleNemDepTurn();
  }, NEMDEP_TURN_MS);
}

async function finishNemDepMatch(winnerIdx) {
  clearNemDepTimers();
  nemDepRoom.phase = 'finished';
  nemDepRoom.throwLocked = false;
  const winner = nemDepRoom.players[winnerIdx];
  const prize = nemDepRoom.pot;
  if (winner && !winner.isBot && prize > 0) {
    try {
      await ensureGameWallet(winner.id);
      const upd = await pool.query(`
        UPDATE game_wallets
        SET balance = balance + $2, total_won = total_won + $2, matches_won = matches_won + 1, updated_at = CURRENT_TIMESTAMP
        WHERE telegram_id = $1
        RETURNING balance, matches_won AS "matchesWon"
      `, [winner.id, prize]);
      io.to(`myplaylist:${winner.id}`).emit('baucua:wallet', {
        telegramId: winner.id,
        balance: Math.max(0, Number(upd.rows[0]?.balance) || 0),
        matchesWon: Number(upd.rows[0]?.matchesWon) || 0,
      });
    } catch (err) {
      console.error('❌ NemDep payout error:', err);
    }
  }
  nemDepRoom.lastWinner = winner ? { name: winner.name, petName: winner.petName, prize } : null;
  broadcastNemDepState();

  nemDepRoom.resolveTimer = setTimeout(() => {
    nemDepRoom.phase = 'lobby';
    nemDepRoom.pot = 0;
    for (let i = 0; i < 2; i++) {
      if (nemDepRoom.players[i]) {
        nemDepRoom.players[i].hp = 200;
        nemDepRoom.players[i].doubleLeft = 1;
        nemDepRoom.players[i].goldLeft = 1;
      }
    }
    broadcastNemDepState();
  }, 5500);
}

function executeNemDepThrow(shooterIdx, rawVx, rawVy, skill) {
  if (nemDepRoom.phase !== 'playing' || nemDepRoom.throwLocked || shooterIdx !== nemDepRoom.turnIndex) return;
  const shooter = nemDepRoom.players[shooterIdx];
  const targetIdx = shooterIdx === 0 ? 1 : 0;
  const target = nemDepRoom.players[targetIdx];
  if (!shooter || !target) return;

  clearNemDepTimers();
  nemDepRoom.throwLocked = true;

  let vx = Number(rawVx) || 0;
  let vy = Number(rawVy) || 0;
  const spd = Math.hypot(vx, vy);
  if (spd > 780) {
    vx = (vx / spd) * 780;
    vy = (vy / spd) * 780;
  }

  const isDouble = skill === 'double' && shooter.doubleLeft > 0;
  const isGold = skill === 'gold' && shooter.goldLeft > 0;
  if (isDouble) shooter.doubleLeft -= 1;
  if (isGold) shooter.goldLeft -= 1;

  const shots = [];
  shots.push(simulateNemDepShot(shooterIdx, vx, vy, nemDepRoom.wind, isGold));
  if (isDouble) {
    shots.push(simulateNemDepShot(shooterIdx, vx * 0.94, vy * 1.04, nemDepRoom.wind, false));
  }

  let totalDmg = 0;
  for (const s of shots) totalDmg += s.damage;
  target.hp = Math.max(0, target.hp - totalDmg);

  io.to(NEMDEP_ROOM).emit('nemdep:throwResult', {
    shooterIdx,
    shots,
    hp0: nemDepRoom.players[0]?.hp ?? 0,
    hp1: nemDepRoom.players[1]?.hp ?? 0,
  });

  nemDepRoom.resolveTimer = setTimeout(() => {
    if (nemDepRoom.phase !== 'playing') return;
    if (target.hp <= 0) {
      finishNemDepMatch(shooterIdx);
    } else {
      nemDepRoom.turnIndex = targetIdx;
      nemDepRoom.wind = randomNemDepWind();
      scheduleNemDepTurn();
    }
  }, isDouble ? 2200 : 1750);
}

// ==================== TRANH QUẢ LÀNG QUÊ (2v2 / 3v3 TEAM GAME) ====================
// ==================== TRUYỀN BOM HẸN GIỜ (HOT POTATO ARENA v2) ====================
const BOMB_W = 760;
const BOMB_H = 440;
const BOMB_MIN_X = 34;
const BOMB_MAX_X = 726;
const BOMB_MIN_Y = 44;
const BOMB_MAX_Y = 404;
const BOMB_PLAYER_R = 20;
const BOMB_ALLOWED_BETS = new Set([0, 100, 300, 500]);
const BOMB_OBSTACLES = [];
const BOMB_POWERUP_TYPES = ['speed', 'reflect', 'freeze'];

const bombRooms = new Map();
let nextBombRoomId = 1;
let nextBombPowerupId = 1;

function createBombPlayer({ id, name, petCat, isBot, ready }) {
  return {
    id: String(id),
    name,
    petId: petCat.id,
    petName: petCat.name,
    spriteUrl: petCat.spriteUrl,
    spriteRows: petCat.spriteRows || 6,
    isBot: Boolean(isBot),
    ready: Boolean(ready),
    alive: true,
    x: BOMB_W / 2,
    y: BOMB_H / 2,
    vx: 0,
    vy: 0,
    kvx: 0,
    kvy: 0,
    inputX: 0,
    inputY: 0,
    facing: 1,
    dashUntil: 0,
    dashCooldownUntil: 0,
    immuneUntil: 0,
    boostUntil: 0,
    stunUntil: 0,
    slowUntil: 0,
    hasReflectShield: false,
    lastPasserId: null,
    noReturnUntil: 0,
    botTargetAt: 0,
    botJitterAt: 0,
    botJitterX: 0,
    botJitterY: 0,
  };
}

function resolveBombObstacleCollision(p) {
  for (const ob of BOMB_OBSTACLES) {
    const cx = Math.max(ob.x, Math.min(p.x, ob.x + ob.w));
    const cy = Math.max(ob.y, Math.min(p.y, ob.y + ob.h));
    const dx = p.x - cx;
    const dy = p.y - cy;
    const d = Math.hypot(dx, dy);
    if (d < BOMB_PLAYER_R) {
      if (d > 0.001) {
        const push = BOMB_PLAYER_R - d;
        p.x += (dx / d) * push;
        p.y += (dy / d) * push;
      } else {
        p.y = ob.y - BOMB_PLAYER_R;
      }
    }
  }
}

function passBombTo(room, fromPlayer, toPlayer, now, aliveCount) {
  if (!fromPlayer || !toPlayer || fromPlayer.id === toPlayer.id) return false;
  if (aliveCount > 2 && toPlayer.id === fromPlayer.lastPasserId && now < fromPlayer.noReturnUntil) return false;
  if (now < toPlayer.immuneUntil) return false;

  const dx = toPlayer.x - fromPlayer.x;
  const dy = toPlayer.y - fromPlayer.y;
  const d = Math.hypot(dx, dy) || 1;
  const nx = dx / d;
  const ny = dy / d;

  if (toPlayer.hasReflectShield) {
    toPlayer.hasReflectShield = false;
    fromPlayer.kvx = -nx * 360;
    fromPlayer.kvy = -ny * 360;
    fromPlayer.stunUntil = now + 450;
    room.passImmuneUntil = now + 500;
    io.to(`bomb:room:${room.id}`).emit('bomb:vfx', { type: 'reflect', x: toPlayer.x, y: toPlayer.y });
    return false;
  }

  room.bombHolderId = toPlayer.id;
  room.passImmuneUntil = now + (aliveCount <= 2 ? 1500 : 750);
  toPlayer.lastPasserId = fromPlayer.id;
  toPlayer.noReturnUntil = now + 2200;
  fromPlayer.immuneUntil = now + 1500;
  fromPlayer.boostUntil = now + 1200;
  toPlayer.stunUntil = now + 260;
  fromPlayer.kvx = -nx * 240;
  fromPlayer.kvy = -ny * 240;
  toPlayer.kvx = nx * 180;
  toPlayer.kvy = ny * 180;
  io.to(`bomb:room:${room.id}`).emit('bomb:vfx', { type: 'pass', x: toPlayer.x, y: toPlayer.y });
  return true;
}

function createBombRoom(hostId, hostName, maxPlayers, bet, petCat) {
  const id = String(nextBombRoomId++);
  const cap = [4, 6, 8].includes(Number(maxPlayers)) ? Number(maxPlayers) : 4;
  const room = {
    id,
    roomName: `Phòng #${id} (${cap} ng)`,
    hostId: String(hostId),
    maxPlayers: cap,
    bet: BOMB_ALLOWED_BETS.has(Number(bet)) ? Number(bet) : 0,
    pot: 0,
    phase: 'lobby',
    players: new Map(),
    spectators: new Map(),
    bombHolderId: null,
    roundEndsAt: 0,
    passImmuneUntil: 0,
    roundPauseUntil: 0,
    powerups: [],
    nextPowerupAt: 0,
    chatMessages: [],
    nextChatId: 1,
    winner: null,
    lastPayout: 0,
    tickTimer: null,
    resetTimer: null,
  };
  room.players.set(String(hostId), createBombPlayer({
    id: String(hostId),
    name: hostName,
    petCat: petCat || PET_CATALOG[0],
    isBot: false,
    ready: true,
  }));
  bombRooms.set(id, room);
  return room;
}

function findBombRoomByUser(tid) {
  const id = String(tid || '');
  for (const r of bombRooms.values()) {
    if (r.players.has(id) || r.spectators.has(id)) return r;
  }
  return null;
}

function getBombLobbyList() {
  return Array.from(bombRooms.values()).map((r) => ({
    id: r.id,
    roomName: r.roomName,
    bet: r.bet,
    phase: r.phase,
    playerCount: r.players.size,
    maxPlayers: r.maxPlayers,
    spectatorCount: r.spectators.size,
  }));
}

function broadcastBombLobby() {
  io.to('bomb:lobby').emit('bomb:lobby', { rooms: getBombLobbyList() });
}

function getBombRoomPublicState(room) {
  const now = Date.now();
  const remMs = room.phase === 'playing' && room.roundEndsAt > 0 ? Math.max(0, room.roundEndsAt - now) : 0;
  return {
    id: room.id,
    roomName: room.roomName,
    hostId: room.hostId,
    maxPlayers: room.maxPlayers,
    bet: room.bet,
    pot: room.pot,
    phase: room.phase,
    bombHolderId: room.bombHolderId,
    roundRemainingMs: remMs,
    obstacles: BOMB_OBSTACLES,
    powerups: room.powerups,
    winner: room.winner,
    lastPayout: room.lastPayout,
    players: Array.from(room.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      petId: p.petId,
      petName: p.petName,
      spriteUrl: p.spriteUrl,
      spriteRows: p.spriteRows,
      isBot: p.isBot,
      ready: p.ready,
      alive: p.alive,
      x: Math.round(p.x),
      y: Math.round(p.y),
      vx: Math.round(p.vx),
      vy: Math.round(p.vy),
      facing: p.facing,
      dashing: now < (p.dashUntil || 0),
      immune: now < (p.immuneUntil || 0),
      boosted: now < (p.boostUntil || 0),
      slowed: now < (p.slowUntil || 0),
      hasReflect: Boolean(p.hasReflectShield),
      dashCooldownMs: Math.max(0, (p.dashCooldownUntil || 0) - now),
    })),
    spectators: Array.from(room.spectators.values()),
    chatMessages: room.chatMessages.slice(-30),
  };
}

function broadcastBombRoom(room) {
  io.to(`bomb:room:${room.id}`).emit('bomb:state', getBombRoomPublicState(room));
}

function startBombRound(room, now) {
  const alive = Array.from(room.players.values()).filter((p) => p.alive);
  if (alive.length <= 1) return false;
  const holder = alive[Math.floor(Math.random() * alive.length)];
  for (const p of alive) {
    p.lastPasserId = null;
    p.noReturnUntil = 0;
    p.immuneUntil = 0;
    p.stunUntil = 0;
  }
  room.bombHolderId = holder.id;
  room.roundEndsAt = now + 10000 + Math.floor(Math.random() * 6000);
  room.passImmuneUntil = now + 850;
  room.roundPauseUntil = 0;
  if (!room.nextPowerupAt) room.nextPowerupAt = now + 4500;
  return true;
}

async function finishBombMatch(room, winnerPlayer) {
  if (room.phase !== 'playing') return;
  clearInterval(room.tickTimer);
  room.tickTimer = null;
  room.phase = 'finished';
  room.bombHolderId = null;
  room.powerups = [];
  room.winner = winnerPlayer ? { id: winnerPlayer.id, name: winnerPlayer.name } : null;
  let payout = 0;

  if (winnerPlayer && !winnerPlayer.isBot && room.pot > 0) {
    payout = room.pot;
    try {
      await ensureGameWallet(winnerPlayer.id);
      const upd = await pool.query(`
        UPDATE game_wallets
        SET balance = balance + $2, total_won = total_won + $2, matches_won = matches_won + 1, updated_at = CURRENT_TIMESTAMP
        WHERE telegram_id = $1
        RETURNING balance, matches_won AS "matchesWon"
      `, [winnerPlayer.id, payout]);
      if (upd.rows.length) {
        io.to(`myplaylist:${winnerPlayer.id}`).emit('baucua:wallet', {
          telegramId: winnerPlayer.id,
          balance: Math.max(0, Number(upd.rows[0].balance) || 0),
          matchesWon: Number(upd.rows[0].matchesWon) || 0,
        });
      }
    } catch (err) {
      console.error('❌ Bomb payout error:', err);
    }
  }
  room.lastPayout = payout;
  broadcastBombRoom(room);
  broadcastBombLobby();

  clearTimeout(room.resetTimer);
  room.resetTimer = setTimeout(() => {
    if (!bombRooms.has(room.id)) return;
    room.phase = 'lobby';
    room.pot = 0;
    room.bombHolderId = null;
    room.powerups = [];
    room.winner = null;
    for (const p of room.players.values()) {
      p.alive = true;
      p.ready = p.isBot || p.id === room.hostId;
      p.dashUntil = 0; p.dashCooldownUntil = 0;
      p.immuneUntil = 0; p.boostUntil = 0;
      p.stunUntil = 0; p.slowUntil = 0;
      p.hasReflectShield = false;
      p.lastPasserId = null; p.noReturnUntil = 0;
    }
    broadcastBombRoom(room);
    broadcastBombLobby();
  }, 4500);
}

function tickBombRoom(room) {
  if (room.phase !== 'playing') return;
  const now = Date.now();
  const dt = 0.033;
  const alive = Array.from(room.players.values()).filter((p) => p.alive);

  if (alive.length <= 1) {
    finishBombMatch(room, alive[0] || null);
    return;
  }

  if (room.roundPauseUntil > 0) {
    if (now >= room.roundPauseUntil) startBombRound(room, now);
    broadcastBombRoom(room);
    return;
  }

  const holder = room.players.get(room.bombHolderId);
  if (!holder || !holder.alive) {
    startBombRound(room, now);
    broadcastBombRoom(room);
    return;
  }

  // Nổ bom + Sóng xung kích đẩy văng người đứng gần
  if (room.roundEndsAt > 0 && now >= room.roundEndsAt) {
    holder.alive = false;
    io.to(`bomb:room:${room.id}`).emit('bomb:vfx', { type: 'explode', x: holder.x, y: holder.y, name: holder.name });
    for (const other of alive) {
      if (other.id === holder.id) continue;
      const dx = other.x - holder.x;
      const dy = other.y - holder.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < 155) {
        const force = (1 - d / 155) * 420;
        other.kvx += (dx / d) * force;
        other.kvy += (dy / d) * force;
      }
    }
    const remain = Array.from(room.players.values()).filter((p) => p.alive);
    if (remain.length <= 1) {
      finishBombMatch(room, remain[0] || null);
      return;
    }
    room.bombHolderId = null;
    room.roundPauseUntil = now + 1500;
    broadcastBombRoom(room);
    return;
  }

  // Spawn Power-up định kỳ
  if (now >= room.nextPowerupAt && room.powerups.length < 2) {
    room.nextPowerupAt = now + 6500 + Math.floor(Math.random() * 2500);
    const type = BOMB_POWERUP_TYPES[Math.floor(Math.random() * BOMB_POWERUP_TYPES.length)];
    const px = 90 + Math.random() * (BOMB_W - 180);
    const py = 75 + Math.random() * (BOMB_H - 150);
    room.powerups.push({ id: nextBombPowerupId++, type, x: Math.round(px), y: Math.round(py) });
  }

  // Di chuyển có quán tính + Bot AI + Knockback
  for (const p of alive) {
    const isHolder = p.id === holder.id;
    let ix = p.inputX;
    let iy = p.inputY;

    if (p.isBot) {
      if (isHolder) {
        let best = null;
        let bestD = Infinity;
        for (const t of alive) {
          if (t.id === p.id) continue;
          if (alive.length > 2 && t.id === p.lastPasserId && now < p.noReturnUntil) continue;
          if (now < t.immuneUntil) continue;
          const d = Math.hypot(t.x - p.x, t.y - p.y) + (t.hasReflectShield ? 140 : 0);
          if (d < bestD) { bestD = d; best = t; }
        }
        if (best) {
          ix = (best.x - p.x) / (Math.hypot(best.x - p.x, best.y - p.y) || 1);
          iy = (best.y - p.y) / (Math.hypot(best.x - p.x, best.y - p.y) || 1);
          if (bestD < 115 && now >= p.dashCooldownUntil && now >= p.stunUntil) {
            p.dashUntil = now + 220;
            p.dashCooldownUntil = now + 2100;
            io.to(`bomb:room:${room.id}`).emit('bomb:vfx', { type: 'dash', x: p.x, y: p.y });
          }
        }
      } else {
        const dx = p.x - holder.x;
        const dy = p.y - holder.y;
        const d = Math.hypot(dx, dy) || 1;
        if (now >= p.botJitterAt) {
          p.botJitterAt = now + 400 + Math.random() * 400;
          p.botJitterX = (Math.random() - 0.5) * 0.65;
          p.botJitterY = (Math.random() - 0.5) * 0.65;
        }
        const wallX = p.x < 95 ? 0.85 : (p.x > BOMB_W - 95 ? -0.85 : 0);
        const wallY = p.y < 95 ? 0.85 : (p.y > BOMB_H - 95 ? -0.85 : 0);
        ix = (d < 260 ? dx / d : 0) + p.botJitterX + wallX;
        iy = (d < 260 ? dy / d : 0) + p.botJitterY + wallY;
        const m = Math.hypot(ix, iy);
        if (m > 1) { ix /= m; iy /= m; }
      }
    }

    let targetSpeed = isHolder ? 235 : 195;
    if (now < p.boostUntil) targetSpeed *= 1.42;
    if (now < p.slowUntil) targetSpeed *= 0.58;
    if (now < p.dashUntil) targetSpeed *= 1.75;
    if (now < p.stunUntil) targetSpeed = 0;

    // Quán tính mượt + ma sát knockback
    const tvx = ix * targetSpeed;
    const tvy = iy * targetSpeed;
    p.vx += (tvx - p.vx) * 0.36;
    p.vy += (tvy - p.vy) * 0.36;
    p.kvx *= 0.8;
    p.kvy *= 0.8;

    if (Math.abs(p.vx) > 8) p.facing = p.vx > 0 ? 1 : -1;
    p.x = Math.max(BOMB_MIN_X, Math.min(BOMB_MAX_X, p.x + (p.vx + p.kvx) * dt));
    p.y = Math.max(BOMB_MIN_Y, Math.min(BOMB_MAX_Y, p.y + (p.vy + p.kvy) * dt));
    resolveBombObstacleCollision(p);
  }

  // Va chạm đàn hồi giữa các Pet & Húc khi Lướt
  for (let i = 0; i < alive.length; i++) {
    for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i];
      const b = alive[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const minD = BOMB_PLAYER_R * 2;
      if (d > 0.001 && d < minD) {
        const nx = dx / d;
        const ny = dy / d;
        const overlap = (minD - d) * 0.5;
        a.x -= nx * overlap; a.y -= ny * overlap;
        b.x += nx * overlap; b.y += ny * overlap;
        if (now < a.dashUntil && now >= b.dashUntil) {
          b.kvx += nx * 280; b.kvy += ny * 280;
        } else if (now < b.dashUntil && now >= a.dashUntil) {
          a.kvx -= nx * 280; a.kvy -= ny * 280;
        }
      }
    }
  }

  // Nhặt Power-up
  for (let i = room.powerups.length - 1; i >= 0; i--) {
    const pu = room.powerups[i];
    for (const p of alive) {
      if (Math.hypot(p.x - pu.x, p.y - pu.y) < 32) {
        if (pu.type === 'speed') {
          p.boostUntil = now + 4000;
        } else if (pu.type === 'reflect') {
          p.hasReflectShield = true;
        } else if (pu.type === 'freeze') {
          for (const o of alive) {
            if (o.id !== p.id && Math.hypot(o.x - p.x, o.y - p.y) < 170) {
              o.slowUntil = now + 2600;
            }
          }
        }
        io.to(`bomb:room:${room.id}`).emit('bomb:vfx', { type: 'powerup', powerType: pu.type, x: pu.x, y: pu.y });
        room.powerups.splice(i, 1);
        break;
      }
    }
  }

  // Chuyền bom khi áp sát (Anti-PingPong)
  if (now >= room.passImmuneUntil && now >= holder.stunUntil) {
    let target = null;
    let minDist = 44;
    for (const t of alive) {
      if (t.id === holder.id) continue;
      if (alive.length > 2 && t.id === holder.lastPasserId && now < holder.noReturnUntil) continue;
      if (now < t.immuneUntil) continue;
      const d = Math.hypot(t.x - holder.x, t.y - holder.y);
      if (d < minDist) {
        minDist = d;
        target = t;
      }
    }
    if (target) {
      passBombTo(room, holder, target, now, alive.length);
    }
  }

  broadcastBombRoom(room);
}

async function finishBumperMatch() {
  if (bumperArenaState.phase !== 'playing') return;
  clearInterval(bumperArenaState.tickTimer);
  bumperArenaState.phase = 'finished';

  const ranked = Array.from(bumperArenaState.players.values()).sort((a, b) => {
    if (a.alive !== b.alive) return a.alive ? -1 : 1;
    if (b.eliminatedAt !== a.eliminatedAt) return b.eliminatedAt - a.eliminatedAt;
    return b.koCount - a.koCount;
  });

  const pot = bumperArenaState.pot;
  const humanWinners = ranked.filter((p) => !p.isBot);
  const payouts = new Map();
  if (pot > 0 && humanWinners.length > 0) {
    if (humanWinners.length === 1) {
      payouts.set(humanWinners[0].id, pot);
    } else {
      const top1 = Math.floor(pot * 0.7);
      const top2 = pot - top1;
      payouts.set(humanWinners[0].id, top1);
      payouts.set(humanWinners[1].id, top2);
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const [tid, prize] of payouts.entries()) {
        if (prize <= 0) continue;
        const hp = bumperArenaState.players.get(tid);
        await ensureGameWallet(tid, client);
        const upd = await client.query(
          'UPDATE game_wallets SET balance = balance + $2, matches_won = matches_won + 1, updated_at = NOW() WHERE telegram_id = $1 RETURNING balance, matches_won',
          [tid, prize]
        );
        if (upd.rows.length) {
          io.to(`myplaylist:${tid}`).emit('baucua:wallet', {
            telegramId: tid,
            balance: Number(upd.rows[0].balance),
            matchesWon: Number(upd.rows[0].matches_won || 0),
          });
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      console.error('❌ Bumper prize payout error:', err);
    } finally {
      client.release();
    }
  }

  bumperArenaState.lastResult = {
    pot,
    rankings: ranked.slice(0, 5).map((p, idx) => ({
      rank: idx + 1,
      id: p.id,
      name: p.name,
      petName: p.petName,
      koCount: p.koCount,
      alive: p.alive,
      prize: payouts.get(p.id) || 0,
    })),
  };

  broadcastBumperState();
  io.to(BUMPER_ARENA_ROOM).emit('bumper:result', bumperArenaState.lastResult);

  clearTimeout(bumperArenaState.phaseTimer);
  bumperArenaState.phaseTimer = setTimeout(() => {
    bumperArenaState.phase = 'lobby';
    bumperArenaState.pot = 0;
    bumperArenaState.arenaRadius = BUMPER_BASE_RADIUS;
    for (const p of bumperArenaState.players.values()) {
      p.ready = p.isBot;
      p.alive = true;
      p.koCount = 0;
    }
    broadcastBumperState();
  }, 5500);
}

// ==================== CỜ CÁ NGỰA PET (LUDO PET MULTIPLAYER) ====================
const CANGUA_LOBBY_ROOM = 'cangua:lobby';
const CANGUA_RING_LEN = 64;
const CANGUA_COLORS = ['red', 'blue', 'yellow', 'green'];
const CANGUA_COLOR_LABELS = {
  red: 'Nhà Đỏ',
  blue: 'Nhà Xanh Dương',
  yellow: 'Nhà Vàng',
  green: 'Nhà Xanh Lá',
};
// Clockwise start indices on 64-tile outer ring matching cangua-board-pixel.webp:
// Blue (Top →) = 0, Green (Right ↓) = 16, Yellow (Bottom ←) = 32, Red (Left ↑) = 48
const CANGUA_START_INDEX = {
  blue: 0,
  green: 16,
  yellow: 32,
  red: 48,
};

const canguaTables = new Map();
let canguaNextTableSeq = 1;

function pick4RandomPets() {
  const poolPets = [...PET_CATALOG];
  for (let i = poolPets.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [poolPets[i], poolPets[j]] = [poolPets[j], poolPets[i]];
  }
  return poolPets.slice(0, 4).map((p) => ({
    id: p.id,
    name: p.name,
    spriteUrl: p.spriteUrl,
    spriteRows: p.spriteRows || 6,
  }));
}

function getCanGuaTableRoom(tableId) {
  return `cangua:table:${tableId}`;
}

function createCanGuaSeat(seatIndex, color, pet) {
  return {
    seatIndex,
    color,
    colorLabel: CANGUA_COLOR_LABELS[color],
    pet,
    playerId: null,
    playerName: null,
    isBot: false,
    ready: false,
    pieces: [],
  };
}

function initCanGuaPieces(seat, mode) {
  const count = mode === 'fast' ? 2 : 4;
  seat.pieces = Array.from({ length: count }, (_, idx) => ({
    id: idx,
    // Quân đầu tiên đứng sẵn ở ô xuất phát ngay đầu ván để rút ngắn thời gian chờ
    state: idx === 0 ? 'ring' : 'yard',
    steps: idx === 0 ? 0 : -1,
    homeSlot: -1,
  }));
}

function getOuterTileIndex(color, steps) {
  if (steps < 0 || steps >= CANGUA_RING_LEN) return -1;
  return (CANGUA_START_INDEX[color] + steps) % CANGUA_RING_LEN;
}

function isSeatFinished(seat, mode) {
  const targetCount = mode === 'fast' ? 2 : 4;
  const requiredTop = mode === 'fast' ? [4, 5] : [2, 3, 4, 5];
  if (!seat.pieces.length) return false;
  const slots = seat.pieces.filter((pc) => pc.state === 'home').map((pc) => pc.homeSlot);
  if (slots.length < targetCount) return false;
  return requiredTop.every((req) => slots.includes(req));
}

function computeValidCanGuaMoves(table, seatIndex, diceInput) {
  const seat = table.seats[seatIndex];
  if (!seat || !seat.playerId) return [];
  const diceValues = (Array.isArray(diceInput) ? diceInput : [Number(diceInput) || 1]).filter((v) => v >= 1 && v <= 6);
  if (!diceValues.length) return [];

  const moves = [];
  const startOuter = CANGUA_START_INDEX[seat.color];

  const findAtOuter = (outerIdx) => {
    for (const s of table.seats) {
      if (!s.playerId) continue;
      for (const pc of s.pieces) {
        if (pc.state === 'ring' && getOuterTileIndex(s.color, pc.steps) === outerIdx) {
          return { seatIndex: s.seatIndex, pieceIndex: pc.id, color: s.color };
        }
      }
    }
    return null;
  };

  // Tạo các tổ hợp xúc xắc có thể dùng: từng viên lẻ hoặc tổng cả 2 viên
  const dieOptions = [];
  if (diceValues.length >= 2) {
    const [d1, d2] = diceValues;
    dieOptions.push({ steps: d1 + d2, usedDice: [d1, d2], label: `Đi cả ${d1}+${d2}=${d1 + d2} ô` });
    dieOptions.push({ steps: d1, usedDice: [d1], label: `Dùng viên ${d1}` });
    if (d2 !== d1) {
      dieOptions.push({ steps: d2, usedDice: [d2], label: `Dùng viên ${d2}` });
    }
  } else {
    dieOptions.push({ steps: diceValues[0], usedDice: [diceValues[0]], label: `Đi ${diceValues[0]} ô` });
  }

  const isPair = diceValues.length >= 2 && diceValues[0] === diceValues[1];
  const isOneSix = diceValues.length >= 2 && ((diceValues[0] === 1 && diceValues[1] === 6) || (diceValues[0] === 6 && diceValues[1] === 1));
  const canDeploy = isPair || isOneSix;

  for (const pc of seat.pieces) {
    if (pc.state === 'yard') {
      if (canDeploy) {
        const occ = findAtOuter(startOuter);
        if (!occ || occ.seatIndex !== seatIndex) {
          moves.push({
            moveId: `${pc.id}_deploy`,
            pieceIndex: pc.id,
            kind: occ ? 'kick' : 'deploy',
            usedDice: [diceValues[0], diceValues[1]],
            label: isPair ? `Ra quân (đôi ${diceValues[0]})` : 'Ra quân (cặp 1-6)',
            targetState: 'ring',
            targetSteps: 0,
            targetOuter: startOuter,
            victim: occ || null,
          });
        }
      }
      continue;
    }

    if (pc.state === 'ring') {
      const seenRingTarget = new Set();
      const seenHomeTarget = new Set();
      for (const opt of dieOptions) {
        const nextSteps = pc.steps + opt.steps;
        if (nextSteps < CANGUA_RING_LEN) {
          if (seenRingTarget.has(nextSteps)) continue;
          let blocked = false;
          for (let st = pc.steps + 1; st < nextSteps; st++) {
            if (findAtOuter(getOuterTileIndex(seat.color, st))) {
              blocked = true;
              break;
            }
          }
          if (blocked) continue;
          const targetOuter = getOuterTileIndex(seat.color, nextSteps);
          const occ = findAtOuter(targetOuter);
          if (occ && occ.seatIndex === seatIndex) continue;
          seenRingTarget.add(nextSteps);
          moves.push({
            moveId: `${pc.id}_ring_${opt.usedDice.join('+')}`,
            pieceIndex: pc.id,
            kind: occ ? 'kick' : 'walk',
            usedDice: opt.usedDice,
            label: opt.label,
            targetState: 'ring',
            targetSteps: nextSteps,
            targetOuter,
            victim: occ || null,
          });
        } else if (pc.steps === CANGUA_RING_LEN - 1 && opt.steps >= 1 && opt.steps <= 6) {
          const targetSlot = opt.steps - 1;
          if (seenHomeTarget.has(targetSlot)) continue;
          let blocked = false;
          for (let sl = 0; sl <= targetSlot; sl++) {
            if (seat.pieces.some((other) => other.state === 'home' && other.homeSlot === sl)) {
              blocked = true;
              break;
            }
          }
          if (!blocked) {
            seenHomeTarget.add(targetSlot);
            moves.push({
              moveId: `${pc.id}_home_${opt.usedDice.join('+')}`,
              pieceIndex: pc.id,
              kind: 'enter_home',
              usedDice: opt.usedDice,
              label: `Vào chuồng ô ${opt.steps}`,
              targetState: 'home',
              targetHomeSlot: targetSlot,
            });
          }
        }
      }
      continue;
    }

    if (pc.state === 'home') {
      const nextSlot = pc.homeSlot + 1;
      const targetNum = nextSlot + 1;
      if (nextSlot <= 5 && !seat.pieces.some((other) => other.state === 'home' && other.homeSlot === nextSlot)) {
        const advOpt = dieOptions
          .filter((o) => o.steps >= targetNum && o.steps <= 6)
          .sort((a, b) => a.usedDice.length - b.usedDice.length || a.steps - b.steps)[0];
        if (advOpt) {
          moves.push({
            moveId: `${pc.id}_adv_${advOpt.usedDice.join('+')}`,
            pieceIndex: pc.id,
            kind: 'advance_home',
            usedDice: advOpt.usedDice,
            label: `Tiến ô ${targetNum} (${advOpt.usedDice.join('+')})`,
            targetState: 'home',
            targetHomeSlot: nextSlot,
          });
        }
      }
    }
  }
  return moves;
}

function buildCanGuaLobbyPayload() {
  return Array.from(canguaTables.values()).map((t) => ({
    id: t.id,
    hostName: t.hostName,
    bet: t.bet,
    mode: t.mode,
    phase: t.phase,
    playerCount: t.seats.filter((s) => s.playerId).length,
    spectatorCount: t.spectators.size,
  }));
}

function buildCanGuaTablePayload(table) {
  return {
    id: table.id,
    hostId: table.hostId,
    hostName: table.hostName,
    bet: table.bet,
    mode: table.mode,
    phase: table.phase,
    pot: table.pot,
    turnIndex: table.turnIndex,
    rollSeq: table.rollSeq || 0,
    diceValue: table.diceValue,
    diceValues: table.diceValues || [],
    pendingDice: table.pendingDice || [],
    canRoll: table.canRoll,
    canMove: table.canMove,
    consecutiveSixes: table.consecutiveSixes,
    validMoves: table.validMoves || [],
    winnerSeatIndex: table.winnerSeatIndex,
    seats: table.seats.map((s) => ({
      seatIndex: s.seatIndex,
      color: s.color,
      colorLabel: s.colorLabel,
      pet: s.pet,
      playerId: s.playerId,
      playerName: s.playerName,
      isBot: s.isBot,
      ready: s.ready,
      pieces: s.pieces,
    })),
    spectators: Array.from(table.spectators.values()),
    chatMessages: table.chatMessages,
  };
}

function broadcastCanGuaLobby() {
  io.to(CANGUA_LOBBY_ROOM).emit('cangua:lobby', buildCanGuaLobbyPayload());
}

function broadcastCanGuaTable(table) {
  io.to(getCanGuaTableRoom(table.id)).emit('cangua:tableState', buildCanGuaTablePayload(table));
  broadcastCanGuaLobby();
}

function findCanGuaTableByUser(telegramId) {
  const tid = String(telegramId);
  for (const t of canguaTables.values()) {
    if (t.seats.some((s) => s.playerId === tid) || t.spectators.has(tid)) return t;
  }
  return null;
}

function advanceCanGuaTurn(table) {
  for (let offset = 1; offset <= 4; offset++) {
    const idx = (table.turnIndex + offset) % 4;
    if (table.seats[idx].playerId) {
      table.turnIndex = idx;
      break;
    }
  }
  table.diceValue = 0;
  table.consecutiveSixes = 0;
  table.canRoll = true;
  table.canMove = false;
  table.validMoves = [];
  scheduleCanGuaTurn(table);
}

function scheduleCanGuaTurn(table) {
  clearTimeout(table.turnTimer);
  if (table.phase !== 'playing') return;
  const seat = table.seats[table.turnIndex];
  if (!seat || !seat.playerId) return;

  if (seat.isBot) {
    table.turnTimer = setTimeout(() => runCanGuaBotTurn(table), 700);
  } else {
    table.turnTimer = setTimeout(() => {
      if (table.phase !== 'playing') return;
      if (table.canRoll) {
        performCanGuaRoll(table, seat.seatIndex);
      } else if (table.canMove && table.validMoves.length > 0) {
        performCanGuaMove(table, seat.seatIndex, table.validMoves[0].pieceIndex);
      } else {
        advanceCanGuaTurn(table);
        broadcastCanGuaTable(table);
      }
    }, 30000);
  }
}

function runCanGuaBotTurn(table) {
  if (table.phase !== 'playing') return;
  const seat = table.seats[table.turnIndex];
  if (!seat || !seat.isBot) return;

  const pickAndMove = () => {
    if (table.phase !== 'playing' || !table.canMove || !table.validMoves?.length) return;
    const ranked = [...table.validMoves].sort((a, b) => {
      const score = (m) => (m.kind === 'kick' ? 100 : m.kind === 'enter_home' ? 80 : m.kind === 'advance_home' ? 60 : m.kind === 'deploy' ? 50 : (m.targetSteps || 0));
      return score(b) - score(a);
    });
    performCanGuaMove(table, seat.seatIndex, ranked[0].pieceIndex, ranked[0].moveId || null);
  };

  if (table.canRoll) {
    performCanGuaRoll(table, seat.seatIndex);
    if (table.phase === 'playing' && table.canMove && table.validMoves.length > 0) {
      clearTimeout(table.turnTimer);
      // Chờ 3.25s (1.5s lăn + giữ kết quả ở giữa) rồi Bot mới đi quân
      table.turnTimer = setTimeout(pickAndMove, 3250);
    }
  } else if (table.canMove && table.validMoves?.length > 0) {
    clearTimeout(table.turnTimer);
    // Còn viên xúc xắc thứ 2 sau khi tách lẻ: chờ 900ms rồi Bot đi tiếp
    table.turnTimer = setTimeout(pickAndMove, 900);
  }
}

function performCanGuaRoll(table, seatIndex) {
  if (table.phase !== 'playing' || table.turnIndex !== seatIndex || !table.canRoll) return;
  const d1 = Math.floor(Math.random() * 6) + 1;
  const d2 = Math.floor(Math.random() * 6) + 1;
  const dice = d1 + d2;
  const isDouble = d1 === d2;
  const isOneSix = (d1 === 1 && d2 === 6) || (d1 === 6 && d2 === 1);
  const isSpecialRoll = isDouble || isOneSix;
  table.rollSeq = (table.rollSeq || 0) + 1;
  table.diceValues = [d1, d2];
  table.pendingDice = [d1, d2];
  table.turnBonusGranted = isSpecialRoll;
  table.diceValue = dice;
  table.canRoll = false;
  if (isSpecialRoll) {
    table.consecutiveSixes += 1;
    if (table.consecutiveSixes >= 3) {
      io.to(getCanGuaTableRoom(table.id)).emit('cangua:action', { type: 'triple_six', seatIndex, dice, diceValues: [d1, d2] });
      broadcastCanGuaTable(table);
      clearTimeout(table.turnTimer);
      table.turnTimer = setTimeout(() => {
        if (table.phase === 'playing' && table.turnIndex === seatIndex) {
          advanceCanGuaTurn(table);
          broadcastCanGuaTable(table);
        }
      }, 3100);
      return;
    }
  }

  const moves = computeValidCanGuaMoves(table, seatIndex, [d1, d2]);
  table.validMoves = moves;
  if (!moves.length) {
    io.to(getCanGuaTableRoom(table.id)).emit('cangua:action', { type: 'no_move', seatIndex, dice, diceValues: [d1, d2] });
    broadcastCanGuaTable(table);
    clearTimeout(table.turnTimer);
    table.turnTimer = setTimeout(() => {
      if (table.phase !== 'playing' || table.turnIndex !== seatIndex) return;
      if (isSpecialRoll) {
        table.canRoll = true;
        table.canMove = false;
        scheduleCanGuaTurn(table);
      } else {
        advanceCanGuaTurn(table);
      }
      broadcastCanGuaTable(table);
    }, 3100);
    return;
  }

  table.canMove = true;
  scheduleCanGuaTurn(table);
  broadcastCanGuaTable(table);
}

async function finishCanGuaMatch(table, winnerSeatIndex) {
  clearTimeout(table.turnTimer);
  table.phase = 'finished';
  table.winnerSeatIndex = winnerSeatIndex;
  table.canRoll = false;
  table.canMove = false;
  table.validMoves = [];

  const winner = table.seats[winnerSeatIndex];
  const pot = table.pot;
  if (pot > 0 && winner && winner.playerId && !winner.isBot) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await ensureGameWallet(winner.playerId, client);
      const upd = await client.query(
        'UPDATE game_wallets SET balance = balance + $2, matches_won = matches_won + 1, updated_at = NOW() WHERE telegram_id = $1 RETURNING balance, matches_won',
        [winner.playerId, pot]
      );
      await client.query('COMMIT');
      if (upd.rows.length) {
        io.to(`myplaylist:${winner.playerId}`).emit('baucua:wallet', {
          telegramId: winner.playerId,
          balance: Number(upd.rows[0].balance),
          matchesWon: Number(upd.rows[0].matches_won || 0),
        });
      }
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      console.error('❌ finishCanGuaMatch payout error:', err);
    } finally {
      client.release();
    }
  }

  broadcastCanGuaTable(table);

  setTimeout(() => {
    if (!canguaTables.has(table.id)) return;
    table.phase = 'waiting';
    table.pot = 0;
    table.winnerSeatIndex = null;
    table.diceValue = 0;
    table.validMoves = [];
    for (const s of table.seats) {
      s.ready = s.isBot;
      s.pieces = [];
    }
    broadcastCanGuaTable(table);
  }, 5500);
}

function performCanGuaMove(table, seatIndex, pieceIndex, moveId = null) {
  if (table.phase !== 'playing' || table.turnIndex !== seatIndex || !table.canMove) return;
  const move = (moveId ? (table.validMoves || []).find((m) => m.moveId === moveId) : null)
    || (table.validMoves || []).find((m) => m.pieceIndex === pieceIndex);
  if (!move) return;

  const seat = table.seats[seatIndex];
  const piece = seat.pieces.find((pc) => pc.id === pieceIndex);
  if (!piece) return;

  const fromOuter = piece.state === 'ring' ? getOuterTileIndex(seat.color, piece.steps) : -1;
  const fromSteps = piece.steps;
  const fromHomeSlot = piece.homeSlot;

  let victimInfo = null;
  if (move.victim) {
    const vSeat = table.seats[move.victim.seatIndex];
    const vPiece = vSeat?.pieces.find((pc) => pc.id === move.victim.pieceIndex);
    if (vPiece) {
      vPiece.state = 'yard';
      vPiece.steps = -1;
      vPiece.homeSlot = -1;
      victimInfo = {
        seatIndex: vSeat.seatIndex,
        pieceIndex: vPiece.id,
        pet: vSeat.pet,
        outerTile: move.targetOuter,
      };
    }
  }

  if (move.targetState === 'ring') {
    piece.state = 'ring';
    piece.steps = move.targetSteps;
    piece.homeSlot = -1;
  } else if (move.targetState === 'home') {
    piece.state = 'home';
    piece.steps = CANGUA_RING_LEN;
    piece.homeSlot = move.targetHomeSlot;
  }

  io.to(getCanGuaTableRoom(table.id)).emit('cangua:action', {
    type: move.kind === 'kick' ? 'kick' : 'move',
    seatIndex,
    color: seat.color,
    pet: seat.pet,
    pieceIndex,
    fromOuter,
    fromSteps,
    fromHomeSlot,
    targetState: piece.state,
    targetSteps: piece.steps,
    targetOuter: piece.state === 'ring' ? getOuterTileIndex(seat.color, piece.steps) : -1,
    targetHomeSlot: piece.homeSlot,
    dice: table.diceValue,
    diceValues: table.diceValues || [],
    victim: victimInfo,
  });

  if (isSeatFinished(seat, table.mode)) {
    finishCanGuaMatch(table, seatIndex).catch((err) => console.error('❌ finishCanGuaMatch error:', err));
    return;
  }

  if (move.kind === 'kick') table.turnBonusGranted = true;
  const pending = Array.isArray(table.pendingDice) ? [...table.pendingDice] : [];
  for (const ud of (move.usedDice || [])) {
    const idx = pending.indexOf(ud);
    if (idx !== -1) pending.splice(idx, 1);
  }
  table.pendingDice = pending;

  if (pending.length > 0) {
    const nextMoves = computeValidCanGuaMoves(table, seatIndex, pending);
    if (nextMoves.length > 0) {
      table.validMoves = nextMoves;
      table.canRoll = false;
      table.canMove = true;
      scheduleCanGuaTurn(table);
      broadcastCanGuaTable(table);
      return;
    }
  }

  if (table.turnBonusGranted) {
    table.canRoll = true;
    table.canMove = false;
    table.validMoves = [];
    table.pendingDice = [];
    table.turnBonusGranted = false;
    scheduleCanGuaTurn(table);
    broadcastCanGuaTable(table);
  } else {
    advanceCanGuaTurn(table);
    broadcastCanGuaTable(table);
  }
}

function surrenderAndLeaveCanGua(telegramId) {
  const tid = String(telegramId);
  for (const [tableId, table] of canguaTables.entries()) {
    if (table.spectators.has(tid)) {
      table.spectators.delete(tid);
      broadcastCanGuaTable(table);
      continue;
    }
    const seat = table.seats.find((s) => s.playerId === tid || s.disconnectedPlayerId === tid);
    if (!seat) continue;

    const wasCurrentTurn = table.phase === 'playing' && table.turnIndex === seat.seatIndex;
    seat.playerId = null;
    seat.playerName = null;
    seat.isBot = false;
    seat.ready = false;
    seat.pieces = [];
    delete seat.disconnectedPlayerId;
    delete seat.disconnectedName;

    const remainingActive = table.seats.filter((s) => s.playerId);
    const remainingHumans = remainingActive.filter((s) => !s.isBot);

    if (remainingHumans.length === 0) {
      clearTimeout(table.turnTimer);
      canguaTables.delete(tableId);
      broadcastCanGuaLobby();
      continue;
    }

    if (table.hostId === tid) {
      table.hostId = remainingHumans[0].playerId;
      table.hostName = remainingHumans[0].playerName;
    }

    if (table.phase === 'playing' && remainingActive.length === 1) {
      finishCanGuaMatch(table, remainingActive[0].seatIndex).catch((err) => console.error('❌ surrender finishCanGuaMatch error:', err));
      continue;
    }

    if (wasCurrentTurn) {
      advanceCanGuaTurn(table);
    }
    broadcastCanGuaTable(table);
  }
}

function removeUserFromCanGua(telegramId) {
  const tid = String(telegramId);
  const table = findCanGuaTableByUser(tid);
  if (!table) return;

  if (table.spectators.has(tid)) {
    table.spectators.delete(tid);
    broadcastCanGuaTable(table);
    return;
  }

  const seat = table.seats.find((s) => s.playerId === tid && !s.isBot);
  if (!seat) return;

  if (table.phase === 'playing') {
    seat.disconnectedPlayerId = tid;
    seat.disconnectedName = seat.playerName;
    seat.playerId = `bot_dc_${table.id}_${seat.seatIndex}`;
    seat.isBot = true;
    const baseName = String(seat.playerName || 'Người chơi').replace(/(\s*\(Bot\))+$/g, '').trim();
    seat.playerName = `${baseName} (Bot)`;
    scheduleCanGuaTurn(table);
  } else {
    seat.playerId = null;
    seat.playerName = null;
    seat.isBot = false;
    seat.ready = false;
    seat.pieces = [];
    if (table.hostId === tid) {
      const nextHuman = table.seats.find((s) => s.playerId && !s.isBot);
      if (nextHuman) {
        table.hostId = nextHuman.playerId;
        table.hostName = nextHuman.playerName;
      } else {
        clearTimeout(table.turnTimer);
        canguaTables.delete(table.id);
        broadcastCanGuaLobby();
        return;
      }
    }
  }
  broadcastCanGuaTable(table);
}

io.on('connection', (socket) => {
  console.log(`🔌 Socket connected: ${socket.id}`);

  // Quyền của socket chỉ được xác lập sau khi validate Telegram initData.
  // Mặc định false để các socket chưa xác thực không thể thực hiện thao tác Admin.
  socket.authenticated = false;
  socket.isAdmin = false;
  socket.adminRole = null;
  // Chuyển tiếp tín hiệu thêm playlist giữa các thiết bị của cùng Telegram user.
  // Không nhận userId từ client: chỉ socket đã xác thực mới được phát và
  // danh tính luôn lấy từ Telegram initData đã được server xác minh.
  socket.on('playlistSongAdded', (data = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;

    const videoId = String(data.videoId || '').trim();
    // YouTube video ID chuẩn gồm đúng 11 ký tự [A-Za-z0-9_-].
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;

    io.emit('playlistSongAdded', {
      videoId,
      userId: socket.telegramId
    });
  });

  // Không emit state cho socket CHƯA xác thực initData — chỉ sau khi
  // authenticate thành công mới gửi state hiện tại (chống rò rỉ dữ liệu
  // cho bất kỳ ai mở kết nối websocket thuần).

  socket.on('authenticate', async (payload = {}) => {
    const initData = payload.initData || '';
    const deviceInfo = payload.deviceInfo || {};

    // Re-authenticate trên cùng socket phải thay thế hoàn toàn identity cũ.
    // Nếu credential mới không hợp lệ, socket trở về view-only thay vì giữ quyền cũ.
    if (socket.authenticated === true || socketAuth.has(socket.id)) {
      removeOnlineUser(socket.id, true);
    removeUserFromSindes(`guest_${socket.id}`);
    }
    // Re-authenticate phải xóa toàn bộ room gắn với identity cũ. Đặc biệt
    // myplaylist:<telegramId> là room riêng dùng để gửi dữ liệu cá nhân; nếu
    // giữ room này, socket đổi tài khoản có thể nhận thông báo của tài khoản cũ.
    for (const room of Array.from(socket.rooms)) {
      if (
        room.startsWith('theme:') ||
        room.startsWith('myplaylist:') ||
        room.startsWith('myplaylist-watch:') ||
        room === COMMUNITY_CHAT_ROOM
      ) {
        socket.leave(room);
      }
    }
    socket.authenticated = false;
    socket.isAdmin = false;
    socket.adminRole = null;
    socket.telegramId = null;
    console.log(
      `🔑 Authenticate received: socket=${socket.id}, initDataLength=${initData.length}`
    );

    const auth = validateTelegramInitData(initData);

    if (!auth.valid) {
      console.log('❌ Telegram authentication failed:', auth.message);
      socket.emit('adminStatus', {
        isAdmin: false,
        authenticated: false,
        message: auth.message
      });

      // Khởi động Telegram initData (vd: mở ngoài Telegram bằng trình duyệt)
      // -> vẫn gửi state ở chế độ CHỈ XEM để app không treo ở "Đang kết nối".
      // Các thao tác ghi (submit/vote/play/spin) vẫn bị chặn ở HTTP API.
      // Luôn gửi state cho socket chưa xác thực để frontend không bị treo
      // ở trạng thái chờ nếu Telegram initData bị lỗi/đến trễ.
      // Các thao tác ghi vẫn phải qua HTTP API + validateTelegramInitData.
      console.log('👀 View-only socket:', socket.id);
      sendInitialState(socket);
      return;
    }

    const telegramId = String(auth.user.id);
    const adminRole = await getAdminRole(telegramId);
    const admin = adminRole === 'owner' || adminRole === 'admin';
    socket.authenticated = true;
    socket.isAdmin = admin;
    socket.adminRole = adminRole;
    socket.telegramId = telegramId;

    // Phase 3D: room riêng để đồng bộ Theme tới mọi thiết bị của cùng Telegram ID.
    // Chỉ tham gia sau khi initData đã được server xác thực.
    socket.join(`theme:${telegramId}`);

    // Community Chat: mọi Telegram user đã xác thực tham gia cùng một phòng.
    socket.join(COMMUNITY_CHAT_ROOM);

    // Room riêng cho My Playlist của chính Telegram user này.
    // telegramId lấy từ initData đã được server xác thực.
    socket.join(`myplaylist:${telegramId}`);

    // Admin/Owner có thể theo dõi realtime một tài khoản My Playlist cụ thể
    // khi đang mở trang quản trị. Quyền được kiểm tra lại ở server.
    // Xóa listener cũ để tránh đăng ký trùng nếu socket re-authenticate.
    socket.removeAllListeners('watchMyPlaylistUser');
    socket.on('watchMyPlaylistUser', async (payload = {}) => {
      if (socket.authenticated !== true || (socket.adminRole !== 'owner' && socket.adminRole !== 'admin')) {
        return;
      }
      const targetId = String(payload.telegramId || '').trim();
      for (const room of Array.from(socket.rooms)) {
        if (room.startsWith('myplaylist-watch:')) socket.leave(room);
      }
      if (/^\d+$/.test(targetId)) socket.join(`myplaylist-watch:${targetId}`);
    });

    console.log(`🔐 Telegram ID: ${telegramId} | Admin: ${admin}`);

    // Step 8D: chỉ upsert user sau khi Telegram initData đã được xác thực.
    // Nếu ghi registry thất bại, không làm mất phiên đăng nhập/socket hiện tại;
    // lỗi được log để không ảnh hưởng playback và các tính năng realtime.
    try {
      await upsertTelegramUser(auth.user);
      // Community Chat Avatar Phase 1A.4:
      // Đồng bộ avatar trong nền, không chặn đăng nhập.
      syncTelegramUserAvatar(telegramId).catch(error => {
        console.warn(
          '⚠️ Không thể đồng bộ avatar Telegram:',
          error.message
        );
      });
    } catch (error) {
      console.error('❌ Không thể cập nhật users registry:', error.message);
    }

    socket.emit('adminStatus', {
      isAdmin: admin,
      authenticated: true,
      telegramId,
      adminRole: adminRole || null
    });

    // Auto Play mặc định là Ngẫu nhiên. Thiết bị Admin/Owner đầu tiên
    // xác thực sẽ trở thành controller để Auto Play có thể tự chuyển bài.
    if (admin && autoPlayMode === 2 && !autoPlayControllerSocketId) {
      autoPlayControllerSocketId = socket.id;
      broadcastAutoPlayState();
    }

    await addOnlineUser(socket, auth.user, deviceInfo, adminRole);
    broadcastOnlineSummary();

    // Gửi state hiện tại cho socket vừa xác thực.
    sendInitialState(socket);
    emitBauCuaPersonalSnapshot(socket).catch(error => {
      console.warn('⚠️ Không thể đồng bộ Bầu Cua ban đầu:', error.message);
    });

  });

  // ==================== PHASE 6C: FRESH PLAYBACK SYNC ====================
  // Mobile WebView có thể đóng băng iframe khi Mini App xuống nền. Khi user
  // quay lại, gửi lại playback state với serverNow mới nhất để client tính
  // đúng vị trí hiện tại, không cần thay đổi playback version.
  socket.on('requestPlaybackSync', () => {
    socket.emit('playbackSync', getPlaybackState());
  });

  socket.on('requestVolumeSync', () => {
    socket.emit('volumeState', {
      volume: getGlobalVolume(),
      version: globalVolumeVersion
    });
  });

  // ==================== PHASE 6D.1: GLOBAL VOLUME ====================
  // Chỉ Admin được phép thay đổi volume chung. User thường bị từ chối ở
  // server ngay cả khi cố tự emit event bằng DevTools.
  socket.on('volumeChange', (payload = {}) => {
    if (!isAuthenticatedSocketAdmin(socket)) {
      console.warn(`⛔ Từ chối volumeChange từ user thường: socket=${socket.id}`);
      return;
    }

    const nextVolume = setGlobalVolume(payload.volume);
    if (nextVolume == null) return;

    broadcastGlobalVolume();
    console.log(`🔊 Global volume → ${nextVolume}% (Admin socket=${socket.id})`);
  });

  // ==================== ADMIN PLAYBACK CONTROL ====================
  // Pause/Resume dùng chính playbackState + version hiện có. Không ghi DB.
  socket.on('playbackControl', (payload = {}) => {
    if (!isAuthenticatedSocketAdmin(socket)) {
      console.warn(`⛔ Từ chối playbackControl từ user thường: socket=${socket.id}`);
      return;
    }

    const action = payload.action;
    const songId = payload.songId;
    const version = Number(payload.version);

    if (!['pause', 'play'].includes(action) || songId == null || !Number.isFinite(version)) {
      return;
    }

    enqueueGameMutation(async () => {
      const current = getPlaybackState();

      // Nếu state đã thay đổi sau khi Admin bấm nút, không được ghi đè state mới.
      // Gửi state hiện tại riêng cho Admin để UI tự reconcile.
      if (playbackState.songId == null ||
          String(playbackState.songId) !== String(songId) ||
          Number(playbackState.version) !== version) {
        socket.emit('playbackSync', current);
        return;
      }

      let nextPlayback = null;

      if (action === 'pause' && playbackState.status === 'playing') {
        nextPlayback = pausePlayback();
      } else if (action === 'play' && playbackState.status === 'paused') {
        nextPlayback = startPlayback(playbackState.songId, playbackState.position);
      } else {
        socket.emit('playbackSync', current);
        return;
      }

      io.emit('playbackState', nextPlayback);
      broadcastState();
      console.log(
        action === 'pause'
          ? `⏸ Playback PAUSED bài #${songId} tại ${nextPlayback.position.toFixed(1)}s`
          : `▶️ Playback RESUMED bài #${songId} từ ${nextPlayback.position.toFixed(1)}s`
      );
    }).catch(error => {
      console.error('❌ Lỗi xử lý playbackControl:', error);
    });
  });

  // ==================== SYNCHRONIZED SEEK ====================
  // Chỉ xử lý seek khi songId + playback version còn khớp. Admin có thể seek
  // cả khi đang PLAYING và PAUSED; PAUSED vẫn giữ nguyên trạng thái.
  // Mỗi seek tạo một playback version mới để vô hiệu hóa các tín hiệu cũ.
  // Không ghi DB và không broadcast currentTime liên tục.
  socket.on('playbackSeek', (payload = {}) => {
    const songId = payload.songId;
    const version = Number(payload.version);
    const position = Number(payload.position);

    if (songId == null || !Number.isFinite(version) || !Number.isFinite(position)) return;
    if (!isAuthenticatedSocketAdmin(socket)) {
      console.warn(`⛔ Từ chối playbackSeek từ user thường: socket=${socket.id}`);
      return;
    }

    enqueueGameMutation(async () => {
      if (playbackState.songId == null) return;
      if (String(playbackState.songId) !== String(songId)) return;
      if (Number(playbackState.version) !== version) return;
      if (!['playing', 'paused'].includes(playbackState.status)) return;

      const safePosition = Math.max(0, position);
      const seeked = setPlaybackState({
        songId: playbackState.songId,
        status: playbackState.status,
        position: safePosition,
        startedAt: playbackState.status === 'playing' ? Date.now() : null
      });

      io.emit('playbackState', seeked);
      broadcastState();
      console.log(`⏩ Seek playback bài #${songId} → ${safePosition.toFixed(1)}s`);
    }).catch(error => {
      console.error('❌ Lỗi xử lý playbackSeek:', error);
    });
  });

  // YouTube đã phát hết bài. Server tự quyết định chuyển bài ngẫu nhiên,
  // không phụ thuộc vào một API request thứ hai từ đúng trình duyệt controller.
  // Chỉ socket Telegram đã xác thực mới được báo kết thúc; ở chế độ random,
  // yêu cầu phải đến từ Admin/Owner. Song ID + playback version chống tín hiệu cũ.
  socket.on('playbackEnded', (payload = {}) => {
    const songId = payload.songId;
    const version = Number(payload.version);

    if (socket.authenticated !== true || songId == null || !Number.isFinite(version)) return;

    enqueueGameMutation(async () => {
      if (playbackState.songId == null) return;
      if (String(playbackState.songId) !== String(songId)) return;
      if (Number(playbackState.version) !== version) return;
      if (playbackState.status !== 'playing') return;

      if (autoPlayMode !== 0) {
        if (!isAuthenticatedSocketAdmin(socket)) {
          console.warn(`⛔ Bỏ qua playbackEnded Auto Play từ user thường: socket=${socket.id}`);
          return;
        }

        const result = await advanceRandomPlaybackInQueue(songId, version, socket.id);
        if (result.success) {
          console.log(`▶️ Server tự chuyển bài ngẫu nhiên từ socket ${socket.id}`);
        }
        return;
      }

      const stopped = stopPlayback();
      io.emit('playbackState', stopped);
      broadcastState();
      console.log(`⏹ Playback STOPPED vì YouTube đã kết thúc bài #${songId}`);
    }).catch(error => {
      console.error('❌ Lỗi xử lý playbackEnded:', error);
    });
  });

  socket.on('requestOnlineDetails', () => {
    const authState = socketAuth.get(socket.id);

    if (!isAuthenticatedSocketAdmin(socket) || !authState?.isAdmin) {
      return;
    }

    socket.emit('onlineDetails', {
      users: getOnlineDetails(),
      summary: getOnlineSummary()
    });
  });

  // ==================== COMMUNITY GAME: BẦU CUA ĐẠI CHIẾN (15 NGƯỜI / 10 VÁN) ====================
  socket.on('baucua:getState', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    handleBauCuaGetStateSocket(socket).catch(error => {
      console.error('❌ Bầu Cua getState error:', error);
    });
  });

  socket.on('baucua:join', () => {
    if (socket.authenticated !== true || !socket.telegramId) {
      return socket.emit('baucua:error', { message: 'Vui lòng mở trong Telegram để tham gia game.' });
    }
    enqueueBauCuaMutation(() => handleBauCuaJoin(socket)).catch(error => {
      console.error('❌ Bầu Cua join error:', error);
      socket.emit('baucua:error', { message: 'Không thể tham gia sảnh game.' });
    });
  });

  socket.on('baucua:leave', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaLeave(socket)).catch(error => {
      console.error('❌ Bầu Cua leave error:', error);
      socket.emit('baucua:error', { message: 'Không thể rời sảnh lúc này.' });
    });
  });

  socket.on('baucua:startMatch', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaStartMatch(socket)).catch(error => {
      console.error('❌ Bầu Cua startMatch error:', error);
      socket.emit('baucua:error', { message: 'Không thể bắt đầu trận đấu.' });
    });
  });

  socket.on('baucua:placeBet', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaPlaceBet(socket, payload)).catch(error => {
      console.error('❌ Bầu Cua placeBet error:', error);
      socket.emit('baucua:error', { message: 'Không thể đặt cược lúc này.' });
    });
  });

  socket.on('baucua:clearBets', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaClearBets(socket)).catch(error => {
      console.error('❌ Bầu Cua clearBets error:', error);
      socket.emit('baucua:error', { message: 'Không thể hoàn cược lúc này.' });
    });
  });

  socket.on('baucua:toggleReady', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaToggleReady(socket)).catch(error => {
      console.error('❌ Bầu Cua toggleReady error:', error);
      socket.emit('baucua:error', { message: 'Không thể xác nhận trạng thái lúc này.' });
    });
  });

  socket.on('baucua:getLeaderboard', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    handleBauCuaGetLeaderboard(socket).catch(error => {
      console.error('❌ Bầu Cua getLeaderboard error:', error);
      socket.emit('baucua:error', { message: 'Không thể tải bảng xếp hạng lúc này.' });
    });
  });

  socket.on('treasure:create', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleTreasureCreate(socket, payload)).catch(error => {
      console.error('❌ Treasure create error:', error);
      socket.emit('baucua:error', { message: 'Không thể tạo Rương Báu lúc này.' });
    });
  });

  socket.on('treasure:claim', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleTreasureClaim(socket, payload)).catch(error => {
      console.error('❌ Treasure claim error:', error);
      socket.emit('baucua:error', { message: 'Không thể mở Rương Báu lúc này.' });
    });
  });

  socket.on('baucua:claimRelief', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaClaimRelief(socket)).catch(error => {
      console.error('❌ Bầu Cua claimRelief error:', error);
      socket.emit('baucua:error', { message: 'Không thể nhận trợ cấp lúc này.' });
    });
  });

  socket.on('baucua:loanRequest', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaLoanRequest(socket, payload)).catch(error => {
      console.error('❌ Bầu Cua loanRequest error:', error);
      socket.emit('baucua:error', { message: 'Không thể gửi yêu cầu vay Xu.' });
    });
  });

  socket.on('baucua:loanRespond', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaLoanRespond(socket, payload)).catch(error => {
      console.error('❌ Bầu Cua loanRespond error:', error);
      socket.emit('baucua:error', { message: 'Không thể xử lý phiếu vay Xu.' });
    });
  });

  socket.on('baucua:giftCoins', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaGiftCoins(socket, payload)).catch(error => {
      console.error('❌ Bầu Cua giftCoins error:', error);
      socket.emit('baucua:error', { message: 'Không thể tặng Xu lúc này.' });
    });
  });

  socket.on('baucua:dailyCheckin', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaDailyCheckin(socket)).catch(error => {
      console.error('❌ Bầu Cua dailyCheckin error:', error);
      socket.emit('baucua:dailyCheckinResult', {
        ok: false,
        message: 'Không thể điểm danh lúc này. Vui lòng thử lại sau.'
      });
    });
  });

  socket.on('baucua:danmaku', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    if (!bauCuaGameEnabled) return;
    const telegramId = String(socket.telegramId);
    const now = Date.now();
    const lastSent = bauCuaDanmakuCooldown.get(telegramId) || 0;
    if (now - lastSent < BAUCUA_DANMAKU_COOLDOWN_MS) {
      socket.emit('baucua:error', { message: 'Bạn nhắn hơi nhanh, chờ 2 giây nhé!' });
      return;
    }
    const raw = String(payload?.text ?? '').trim().replace(/\s+/g, ' ');
    const text = Array.from(raw).slice(0, BAUCUA_DANMAKU_MAX_CHARS).join('');
    if (!text) return;

    bauCuaDanmakuCooldown.set(telegramId, now);
    const senderName =
      bauCuaRoom.players.get(telegramId)?.name ||
      onlineUsers.get(telegramId)?.name ||
      'Người chơi';

    const danmakuItem = {
      id: crypto.randomBytes(4).toString('hex'),
      telegramId,
      senderName,
      text,
      createdAt: now
    };
    bauCuaRecentDanmaku.push(danmakuItem);
    while (bauCuaRecentDanmaku.length > BAUCUA_DANMAKU_MAX_HISTORY) {
      bauCuaRecentDanmaku.shift();
    }

    io.to(COMMUNITY_CHAT_ROOM).emit('baucua:danmaku', danmakuItem);
  });

  socket.on('baucua:getDebts', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    handleBauCuaGetDebts(socket).catch(error => {
      console.error('❌ Bầu Cua getDebts error:', error);
      socket.emit('baucua:error', { message: 'Không thể tải sổ nợ lúc này.' });
    });
  });

  socket.on('baucua:debtCollectRequest', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaDebtCollectRequest(socket, payload)).catch(error => {
      console.error('❌ Bầu Cua debtCollectRequest error:', error);
      socket.emit('baucua:error', { message: 'Không thể gửi lời đòi nợ lúc này.' });
    });
  });

  socket.on('baucua:debtCollectRespond', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaDebtCollectRespond(socket, payload)).catch(error => {
      console.error('❌ Bầu Cua debtCollectRespond error:', error);
      socket.emit('baucua:error', { message: 'Không thể xử lý phiếu đòi nợ.' });
    });
  });

  socket.on('baucua:debtRepay', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaDebtRepay(socket, payload)).catch(error => {
      console.error('❌ Bầu Cua debtRepay error:', error);
      socket.emit('baucua:error', { message: 'Không thể trả nợ lúc này.' });
    });
  });

  socket.on('baucua:setEnabled', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueBauCuaMutation(() => handleBauCuaSetEnabled(socket, payload)).catch(error => {
      console.error('❌ Bầu Cua setEnabled error:', error);
      socket.emit('baucua:error', { message: 'Không thể thay đổi trạng thái Game lúc này.' });
    });
  });

  // ==================== COMMUNITY GAME: CỜ CARO 1V1 ====================
  socket.on('caro:getLobby', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    socket.emit('caro:lobby', buildCaroLobbyPayload());
    const t = findCaroTableForMember(socket.telegramId);
    socket.emit('caro:tableState', t ? buildCaroTablePayload(t) : null);
  });

  socket.on('caro:createTable', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueCaroMutation(() => handleCaroCreateTable(socket, payload)).catch(error => {
      console.error('❌ Caro createTable error:', error);
      socket.emit('baucua:error', { message: 'Không thể tạo bàn Cờ Caro lúc này.' });
    });
  });

  socket.on('caro:joinTable', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueCaroMutation(() => handleCaroJoinTable(socket, payload)).catch(error => {
      console.error('❌ Caro joinTable error:', error);
      socket.emit('baucua:error', { message: 'Không thể vào bàn Cờ Caro lúc này.' });
    });
  });

  socket.on('caro:leaveTable', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueCaroMutation(() => handleCaroLeaveTable(socket)).catch(error => {
      console.error('❌ Caro leaveTable error:', error);
      socket.emit('baucua:error', { message: 'Không thể rời bàn lúc này.' });
    });
  });

  socket.on('caro:updateBet', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueCaroMutation(() => handleCaroUpdateBet(socket, payload)).catch(error => {
      console.error('❌ Caro updateBet error:', error);
      socket.emit('baucua:error', { message: 'Không thể đổi mức cược lúc này.' });
    });
  });

  socket.on('caro:toggleReady', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueCaroMutation(() => handleCaroToggleReady(socket)).catch(error => {
      console.error('❌ Caro toggleReady error:', error);
      socket.emit('baucua:error', { message: 'Không thể xác nhận sẵn sàng lúc này.' });
    });
  });

  socket.on('caro:startRound', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueCaroMutation(() => handleCaroStartRound(socket)).catch(error => {
      console.error('❌ Caro startRound error:', error);
      socket.emit('baucua:error', { message: 'Không thể bắt đầu ván Cờ Caro.' });
    });
  });

  socket.on('caro:previewMove', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueCaroMutation(() => handleCaroPreviewMove(socket, payload)).catch(() => {});
  });

  socket.on('caro:makeMove', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueCaroMutation(() => handleCaroMakeMove(socket, payload)).catch(error => {
      console.error('❌ Caro makeMove error:', error);
      socket.emit('baucua:error', { message: 'Không thể đánh nước đi này.' });
    });
  });

  socket.on('caro:surrender', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueCaroMutation(() => handleCaroSurrender(socket)).catch(error => {
      console.error('❌ Caro surrender error:', error);
      socket.emit('baucua:error', { message: 'Không thể đầu hàng lúc này.' });
    });
  });

  socket.on('caro:togglePause', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueCaroMutation(() => handleCaroTogglePause(socket)).catch(error => {
      console.error('❌ Caro togglePause error:', error);
      socket.emit('baucua:error', { message: 'Không thể tạm dừng lúc này.' });
    });
  });

  socket.on('caro:watchTable', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueCaroMutation(() => handleCaroWatchTable(socket, payload)).catch(error => {
      console.error('❌ Caro watchTable error:', error);
      socket.emit('baucua:error', { message: 'Không thể vào xem bàn cờ lúc này.' });
    });
  });

  socket.on('caro:leaveWatch', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueCaroMutation(() => handleCaroLeaveWatch(socket)).catch(error => {
      console.error('❌ Caro leaveWatch error:', error);
    });
  });

  socket.on('caro:sendChat', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueCaroMutation(() => handleCaroSendChat(socket, payload)).catch(error => {
      console.error('❌ Caro sendChat error:', error);
    });
  });

  socket.on('tienlen:getLobby', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    emitTienLenPersonalSnapshot(socket);
  });

  socket.on('tienlen:createTable', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueTienLenMutation(() => handleTienLenCreateTable(socket, payload)).catch(error => {
      console.error('❌ Tiến Lên createTable error:', error);
      socket.emit('baucua:error', { message: 'Không thể tạo bàn Tiến Lên.' });
    });
  });

  socket.on('tienlen:joinTable', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueTienLenMutation(() => handleTienLenJoinTable(socket, payload)).catch(error => {
      console.error('❌ Tiến Lên joinTable error:', error);
      socket.emit('baucua:error', { message: 'Không thể vào bàn Tiến Lên.' });
    });
  });

  socket.on('tienlen:leaveTable', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueTienLenMutation(() => handleTienLenLeaveTable(socket)).catch(error => {
      console.error('❌ Tiến Lên leaveTable error:', error);
      socket.emit('baucua:error', { message: 'Không thể rời bàn Tiến Lên.' });
    });
  });

  socket.on('tienlen:updateBet', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueTienLenMutation(() => handleTienLenUpdateBet(socket, payload)).catch(error => {
      console.error('❌ Tiến Lên updateBet error:', error);
      socket.emit('baucua:error', { message: 'Không thể đổi cược lúc này.' });
    });
  });

  socket.on('tienlen:toggleReady', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueTienLenMutation(() => handleTienLenToggleReady(socket)).catch(error => {
      console.error('❌ Tiến Lên toggleReady error:', error);
      socket.emit('baucua:error', { message: 'Không thể cập nhật trạng thái Sẵn sàng.' });
    });
  });

  socket.on('tienlen:watchTable', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueTienLenMutation(() => handleTienLenWatchTable(socket, payload)).catch(error => {
      console.error('❌ Tiến Lên watchTable error:', error);
      socket.emit('baucua:error', { message: 'Không thể vào xem bàn lúc này.' });
    });
  });

  socket.on('tienlen:leaveWatch', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueTienLenMutation(() => handleTienLenLeaveWatch(socket)).catch(error => {
      console.error('❌ Tiến Lên leaveWatch error:', error);
    });
  });

  socket.on('tienlen:sendChat', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueTienLenMutation(() => handleTienLenSendChat(socket, payload)).catch(error => {
      console.error('❌ Tiến Lên sendChat error:', error);
    });
  });

  socket.on('tienlen:startMatch', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueTienLenMutation(() => handleTienLenStartMatch(socket)).catch(error => {
      console.error('❌ Tiến Lên startMatch error:', error);
      socket.emit('baucua:error', { message: 'Không thể chia bài lúc này.' });
    });
  });

  socket.on('tienlen:playCards', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueTienLenMutation(() => handleTienLenPlayCards(socket, payload)).catch(error => {
      console.error('❌ Tiến Lên playCards error:', error);
      socket.emit('baucua:error', { message: 'Không thể đánh bài lúc này.' });
    });
  });

  socket.on('tienlen:pass', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueueTienLenMutation(() => handleTienLenPass(socket)).catch(error => {
      console.error('❌ Tiến Lên pass error:', error);
      socket.emit('baucua:error', { message: 'Không thể bỏ lượt lúc này.' });
    });
  });

  // ==================== PET RACE PHASE 4 ====================
  socket.on('petrace:getState', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    socket.emit('petrace:state', buildPetRaceStatePayload(String(socket.telegramId)));
  });

  socket.on('petrace:placeBet', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueuePetRaceMutation(() => handlePetRacePlaceBet(socket, payload)).catch(error => {
      console.error('❌ PetRace placeBet error:', error);
      socket.emit('baucua:error', { message: 'Không thể đặt cược Đua Pet lúc này.' });
    });
  });

  socket.on('petrace:clearBets', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    enqueuePetRaceMutation(() => handlePetRaceClearBets(socket)).catch(error => {
      console.error('❌ PetRace clearBets error:', error);
      socket.emit('baucua:error', { message: 'Không thể hoàn cược Đua Pet lúc này.' });
    });
  });

  socket.on('petrace:startNow', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    if (socket.isAdmin !== true && socket.adminRole !== 'owner') {
      socket.emit('baucua:error', { message: 'Chỉ Admin/Owner mới có thể bấm Xuất phát ngay!' });
      return;
    }
    enqueuePetRaceMutation(() => beginPetRaceRun()).catch(error => {
      console.error('❌ PetRace startNow error:', error);
    });
  });

  socket.on('petrace:setRacers', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    if (socket.adminRole !== 'owner') {
      socket.emit('baucua:error', { message: 'Chỉ Owner mới có quyền thiết lập đội hình Đua Pet!' });
      return;
    }
    enqueuePetRaceMutation(async () => {
      const rawIds = Array.isArray(payload.petIds) ? payload.petIds : [];
      const uniqueValid = [];
      for (const id of rawIds) {
        const clean = String(id || '').trim();
        if (PET_CATALOG_MAP.has(clean) && !uniqueValid.includes(clean)) {
          uniqueValid.push(clean);
        }
      }
      if (uniqueValid.length < 2) {
        socket.emit('baucua:error', { message: 'Cần chọn ít nhất 2 Pet tham gia đường đua!' });
        return;
      }
      petRaceEnabledPetIds = uniqueValid;
      const mult = getPetRacePayoutMultiplier(uniqueValid.length);
      const canApplyNow = petRaceRoom.phase === 'betting' && petRaceRoom.bets.size === 0;
      if (canApplyNow) {
        petRaceRoom.racers = buildPetRaceRacersList();
      }
      broadcastPetRaceState();
      socket.emit('baucua:toast', {
        type: 'success',
        message: canApplyNow
          ? `✅ Đã cập nhật đội hình đua (${uniqueValid.length} Pet · ăn x${mult})!`
          : `✅ Đã lưu đội hình ${uniqueValid.length} Pet (ăn x${mult}), áp dụng từ lượt sau!`
      });
    }).catch(error => {
      console.error('❌ PetRace setRacers error:', error);
      socket.emit('baucua:error', { message: 'Không thể cập nhật đội hình Đua Pet.' });
    });
  });

  function broadcastPetHeavenVisitors() {
    const count = io.sockets.adapter.rooms.get('petheaven:world')?.size || 0;
    io.to('petheaven:world').emit('petheaven:visitors', { count });
  }

  socket.on('petheaven:join', () => {
    socket.join('petheaven:world');
    broadcastPetHeavenVisitors();
  });

  socket.on('petheaven:movePet', (payload = {}) => {
    const ownerId = String(payload.ownerId || socket.telegramId || '').trim();
    const petId = String(payload.petId || '').trim();
    const tx = Math.round(Number(payload.targetX));
    const ty = Math.round(Number(payload.targetY));
    if (!ownerId || !PET_CATALOG_MAP.has(petId) || !Number.isFinite(tx) || !Number.isFinite(ty)) return;
    const clampedX = Math.max(40, Math.min(PET_HEAVEN_WORLD.width - 40, tx));
    const clampedY = Math.max(40, Math.min(PET_HEAVEN_WORLD.height - 40, ty));
    socket.to('petheaven:world').emit('petheaven:petMoved', {
      ownerId,
      petId,
      targetX: clampedX,
      targetY: clampedY,
    });
  });

  socket.on('petheaven:petSay', (payload = {}) => {
    const ownerId = String(payload.ownerId || socket.telegramId || '').trim();
    const petId = String(payload.petId || '').trim();
    const text = String(payload.text || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 40);
    if (!ownerId || !PET_CATALOG_MAP.has(petId) || !text) return;
    io.to('petheaven:world').emit('petheaven:petSaid', {
      ownerId,
      petId,
      text,
      sentAt: Date.now(),
    });
  });

  socket.on('petheaven:petRest', (payload = {}) => {
    const ownerId = String(payload.ownerId || socket.telegramId || '').trim();
    if (!ownerId) return;
    const rawMode = String(payload.mode || '').trim();
    const mode = ['play', 'sleep', 'inside'].includes(rawMode)
      ? rawMode
      : (payload.resting ? 'sleep' : 'play');
    const homeX = Number.isFinite(Number(payload.homeX)) ? Math.round(Number(payload.homeX)) : null;
    const homeY = Number.isFinite(Number(payload.homeY)) ? Math.round(Number(payload.homeY)) : null;
    io.to('petheaven:world').emit('petheaven:petRested', {
      ownerId,
      mode,
      resting: mode !== 'play',
      homeX,
      homeY,
    });
  });

    socket.on('petheaven:petInteract', (payload = {}) => {
    const ownerId = String(payload.ownerId || '').trim();
    const petId = String(payload.petId || '').trim();
    const action = payload.action === 'tease' ? 'tease' : 'pet';
    const actorName = String(payload.actorName || 'Người bạn').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 28) || 'Người bạn';
    if (!ownerId || !PET_CATALOG_MAP.has(petId)) return;
    io.to('petheaven:world').emit('petheaven:petInteracted', {
      ownerId,
      petId,
      action,
      actorName,
      sentAt: Date.now(),
    });
  });

  // ==================== FLAPPY BIRD GHIBLI (CHIM XANH - TOP 5) ====================
  async function buildFlappyLeaderboardData(telegramId) {
    const [topRes, myBestRes, ownBirdRes] = await Promise.all([
      pool.query(`
        SELECT id, telegram_id AS "telegramId", player_name AS "playerName", score, coins_earned AS "coinsEarned", created_at AS "createdAt"
        FROM flappy_bird_scores
        ORDER BY score DESC, created_at ASC
        LIMIT 5
      `),
      telegramId
        ? pool.query('SELECT COALESCE(MAX(score), 0) AS best FROM flappy_bird_scores WHERE telegram_id = $1', [telegramId])
        : Promise.resolve({ rows: [{ best: 0 }] }),
      telegramId
        ? pool.query("SELECT 1 FROM user_pets WHERE telegram_id = $1 AND pet_id = 'blue_bird' LIMIT 1", [telegramId])
        : Promise.resolve({ rowCount: 0 })
    ]);
    return {
      top5: topRes.rows.map((r, idx) => ({
        rank: idx + 1,
        telegramId: String(r.telegramId),
        playerName: r.playerName,
        score: Number(r.score) || 0,
        coinsEarned: Number(r.coinsEarned) || 0,
      })),
      myBestScore: Number(myBestRes.rows[0]?.best || 0),
      hasBlueBird: ownBirdRes.rowCount > 0,
    };
  }

  socket.on('flappy:getLeaderboard', () => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    buildFlappyLeaderboardData(String(socket.telegramId))
      .then((data) => socket.emit('flappy:leaderboard', data))
      .catch((err) => console.error('❌ Flappy getLeaderboard error:', err));
  });

  socket.on('flappy:submitScore', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    const telegramId = String(socket.telegramId);
    const rawScore = Number.parseInt(payload.score, 10);
    const durationMs = Math.max(0, Number.parseInt(payload.durationMs, 10) || 0);
    if (!Number.isInteger(rawScore) || rawScore < 0 || rawScore > 999) {
      return socket.emit('baucua:error', { message: 'Điểm Flappy Bird không hợp lệ.' });
    }
    const maxPlausibleScore = Math.floor(durationMs / 550) + 3;
    const score = Math.min(rawScore, maxPlausibleScore);

    enqueueBauCuaMutation(async () => {
      const ownBirdRes = await pool.query(
        "SELECT 1 FROM user_pets WHERE telegram_id = $1 AND pet_id = 'blue_bird' LIMIT 1",
        [telegramId]
      );
      const hasBlueBird = ownBirdRes.rowCount > 0;
      const baseCoins = Math.floor(score / 10) * 20;
      const coinsEarned = hasBlueBird ? Math.floor(baseCoins * 1.2) : baseCoins;

      const profiles = await fetchTelegramUserProfiles([telegramId]);
      const playerName = profiles.get(telegramId)?.name || onlineUsers.get(telegramId)?.name || 'Người chơi';

      const client = await pool.connect();
      let newBalance = null;
      let matchesWon = 0;
      try {
        await client.query('BEGIN');
        await ensureGameWallet(telegramId, client);
        if (coinsEarned > 0) {
          const upd = await client.query(`
            UPDATE game_wallets
            SET balance = balance + $2, total_won = total_won + $2, updated_at = CURRENT_TIMESTAMP
            WHERE telegram_id = $1
            RETURNING balance, matches_won AS "matchesWon"
          `, [telegramId, coinsEarned]);
          newBalance = Math.max(0, Number(upd.rows[0]?.balance) || 0);
          matchesWon = Number(upd.rows[0]?.matchesWon) || 0;
        }
        if (score > 0) {
          await client.query(`
            INSERT INTO flappy_bird_scores (telegram_id, player_name, score, coins_earned)
            VALUES ($1, $2, $3, $4)
          `, [telegramId, playerName, score, coinsEarned]);
        }
        await client.query('COMMIT');
      } catch (err) {
        try { await client.query('ROLLBACK'); } catch (_) {}
        throw err;
      } finally {
        client.release();
      }

      if (coinsEarned > 0 && newBalance !== null) {
        io.to(`myplaylist:${telegramId}`).emit('baucua:wallet', {
          telegramId,
          balance: newBalance,
          matchesWon,
        });
      }

      const lbData = await buildFlappyLeaderboardData(telegramId);
      socket.emit('flappy:result', {
        score,
        coinsEarned,
        hasBlueBird,
        ...lbData,
      });
      io.to(COMMUNITY_CHAT_ROOM).emit('flappy:leaderboard', { top5: lbData.top5 });
    }).catch((err) => {
      console.error('❌ Flappy submitScore error:', err);
      socket.emit('baucua:error', { message: 'Không thể lưu điểm Flappy Bird lúc này.' });
    });
  });

  // ==================== PET BUMPER ARENA (ĐẤU TRƯỜNG ĐẨY VÒNG PIXEL) ====================
  socket.on('bumper:join', () => {
    socket.join(BUMPER_ARENA_ROOM);
    if (!bumperArenaState.spectators) bumperArenaState.spectators = new Map();
    if (socket.authenticated === true && socket.telegramId) {
      const tid = String(socket.telegramId);
      if (!bumperArenaState.players.has(tid)) {
        const name = onlineUsers.get(socket.id)?.name || 'Khán giả';
        bumperArenaState.spectators.set(tid, { id: tid, name });
        broadcastBumperState();
        return;
      }
    }
    socket.emit('bumper:state', getBumperPublicState());
  });

  socket.on('bumper:leaveView', () => {
    socket.leave(BUMPER_ARENA_ROOM);
    if (socket.telegramId && bumperArenaState.spectators) {
      const tid = String(socket.telegramId);
      if (bumperArenaState.spectators.delete(tid)) {
        broadcastBumperState();
      }
    }
  });

  socket.on('bumper:leave', () => {
    if (socket.telegramId) {
      const tid = String(socket.telegramId);
      removeBumperPlayer(tid);
      if (!bumperArenaState.spectators) bumperArenaState.spectators = new Map();
      const name = onlineUsers.get(socket.id)?.name || 'Khán giả';
      bumperArenaState.spectators.set(tid, { id: tid, name });
      broadcastBumperState();
    }
  });

  socket.on('bumper:joinTable', async (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    if (!bauCuaGameEnabled) {
      return socket.emit('baucua:error', { message: 'Game đang tạm khóa bởi Owner.' });
    }
    if (bumperArenaState.phase !== 'lobby') {
      return socket.emit('baucua:error', { message: 'Trận đấu đang diễn ra, vui lòng chờ ván sau!' });
    }
    const tid = String(auth.telegramId);
    if (bumperArenaState.spectators) bumperArenaState.spectators.delete(tid);
    const existing = bumperArenaState.players.get(tid);
    if (existing) {
      socket.emit('bumper:state', getBumperPublicState());
      return;
    }
    if (bumperArenaState.players.size >= 8) {
      return socket.emit('baucua:error', { message: 'Đấu trường đã đủ tối đa 8 đấu thủ!' });
    }
    const reqPetId = typeof payload.petId === 'string' ? payload.petId : '';
    let chosenPet = PET_CATALOG_MAP.get(reqPetId) || PET_CATALOG[0];
    try {
      const r = await pool.query('SELECT pet_id FROM user_pets WHERE telegram_id = $1', [tid]);
      const owned = new Set(r.rows.map(x => x.pet_id));
      if (reqPetId && owned.has(reqPetId)) {
        chosenPet = PET_CATALOG_MAP.get(reqPetId) || chosenPet;
      } else if (r.rows.length > 0) {
        chosenPet = PET_CATALOG_MAP.get(r.rows[0].pet_id) || chosenPet;
      }
    } catch (_) {}

    if (!bumperArenaState.hostId) {
      bumperArenaState.hostId = tid;
    }
    bumperArenaState.players.set(tid, createBumperPlayer({
      id: tid,
      name: auth.name || 'Người chơi',
      petId: chosenPet.id,
      isBot: false,
      ready: false,
    }));
    broadcastBumperState();
  });

  socket.on('bumper:selectPet', async (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth || bumperArenaState.phase !== 'lobby') return;
    const p = bumperArenaState.players.get(String(auth.telegramId));
    if (!p) return;
    const pet = PET_CATALOG_MAP.get(String(payload.petId || ''));
    if (!pet) return;
    p.petId = pet.id;
    p.petName = pet.name;
    p.spriteUrl = pet.spriteUrl;
    p.spriteRows = pet.spriteRows || 6;
    broadcastBumperState();
  });

  socket.on('bumper:setBet', (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth || bumperArenaState.phase !== 'lobby') return;
    const tid = String(auth.telegramId);
    if (bumperArenaState.hostId && bumperArenaState.hostId !== tid) return;
    const allowed = [0, 100, 300];
    const bet = Number(payload.bet);
    if (allowed.includes(bet)) {
      bumperArenaState.entryBet = bet;
      broadcastBumperState();
    }
  });

  socket.on('bumper:addBot', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth || bumperArenaState.phase !== 'lobby') return;
    if (bumperArenaState.players.size >= 8) return;
    const botIdx = Array.from(bumperArenaState.players.values()).filter(x => x.isBot).length + 1;
    const randomPet = PET_CATALOG[Math.floor(Math.random() * PET_CATALOG.length)];
    const botId = `bot_${Date.now()}_${botIdx}`;
    bumperArenaState.players.set(botId, createBumperPlayer({
      id: botId,
      name: `Bot ${randomPet.name.split(' ')[0]} #${botIdx}`,
      petId: randomPet.id,
      isBot: true,
      ready: true,
    }));
    broadcastBumperState();
  });

  socket.on('bumper:removeBots', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth || bumperArenaState.phase !== 'lobby') return;
    for (const [id, p] of bumperArenaState.players.entries()) {
      if (p.isBot) bumperArenaState.players.delete(id);
    }
    broadcastBumperState();
  });

  socket.on('bumper:ready', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth || bumperArenaState.phase !== 'lobby') return;
    const p = bumperArenaState.players.get(String(auth.telegramId));
    if (!p) return;
    p.ready = !p.ready;
    broadcastBumperState();
  });

  socket.on('bumper:start', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    if (!bauCuaGameEnabled) {
      return socket.emit('baucua:error', { message: 'Game đang tạm khóa bởi Owner.' });
    }
    startBumperMatch(socket, String(auth.telegramId));
  });

  socket.on('bumper:input', (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth || bumperArenaState.phase !== 'playing') return;
    const p = bumperArenaState.players.get(String(auth.telegramId));
    if (!p || !p.alive) return;
    const mx = Math.max(-1, Math.min(1, Number(payload.moveX) || 0));
    const my = Math.max(-1, Math.min(1, Number(payload.moveY) || 0));
    p.inputX = mx;
    p.inputY = my;
    if (payload.dash) {
      triggerBumperDash(p, Date.now());
    }
    if (payload.shoot) {
      triggerBumperSkillshot(p, Date.now(), payload.aimX, payload.aimY);
    }
  });

  // ==================== GHÉT NHAU NÉM DÉP SOCKET HANDLERS ====================
  socket.on('nemdep:join', () => {
    socket.join(NEMDEP_ROOM);
    if (socket.authenticated === true && socket.telegramId) {
      const tid = String(socket.telegramId);
      const isPlayer = nemDepRoom.players.some((p) => p && String(p.id) === tid);
      if (!isPlayer) {
        const name = onlineUsers.get(socket.id)?.name || 'Khán giả';
        nemDepRoom.spectators.set(tid, { id: tid, name });
        broadcastNemDepState();
        return;
      }
    }
    socket.emit('nemdep:state', getNemDepPublicState());
  });

  socket.on('nemdep:leaveView', () => {
    socket.leave(NEMDEP_ROOM);
    if (socket.telegramId && nemDepRoom.spectators.delete(String(socket.telegramId))) {
      broadcastNemDepState();
    }
  });

  socket.on('nemdep:joinTable', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    if (!bauCuaGameEnabled) return socket.emit('baucua:error', { message: 'Game đang tạm khóa bởi Owner.' });
    if (nemDepRoom.phase !== 'lobby') return socket.emit('baucua:error', { message: 'Ván đấu đang diễn ra, vui lòng chờ ván sau!' });
    const tid = String(socket.telegramId);
    if (nemDepRoom.players.some((p) => p && String(p.id) === tid)) return;
    const emptyIdx = nemDepRoom.players.findIndex((p) => !p);
    if (emptyIdx === -1) return socket.emit('baucua:error', { message: 'Bàn Ném Dép đã đủ 2 người chơi!' });

    const petCat = PET_CATALOG_MAP.get(String(payload.petId || '')) || PET_CATALOG[0];
    const name = onlineUsers.get(socket.id)?.name || 'Người chơi';
    nemDepRoom.spectators.delete(tid);
    nemDepRoom.players[emptyIdx] = {
      id: tid,
      name,
      petId: petCat.id,
      petName: petCat.name,
      spriteUrl: petCat.spriteUrl,
      spriteRows: petCat.spriteRows || 6,
      isBot: false,
      hp: 200,
      doubleLeft: 1,
      goldLeft: 1,
    };
    broadcastNemDepState();
  });

  socket.on('nemdep:removeBot', () => {
    if (socket.authenticated !== true || !socket.telegramId || nemDepRoom.phase !== 'lobby') return;
    for (let i = nemDepRoom.players.length - 1; i >= 0; i--) {
      if (nemDepRoom.players[i]?.isBot) {
        nemDepRoom.players[i] = null;
        broadcastNemDepState();
        return;
      }
    }
  });

  socket.on('nemdep:selectPet', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId || nemDepRoom.phase !== 'lobby') return;
    const tid = String(socket.telegramId);
    const p = nemDepRoom.players.find((x) => x && String(x.id) === tid);
    const petCat = PET_CATALOG_MAP.get(String(payload.petId || ''));
    if (!p || !petCat) return;
    p.petId = petCat.id;
    p.petName = petCat.name;
    p.spriteUrl = petCat.spriteUrl;
    p.spriteRows = petCat.spriteRows || 6;
    broadcastNemDepState();
  });

  socket.on('nemdep:removeBot', () => {
    if (socket.authenticated !== true || !socket.telegramId || nemDepRoom.phase !== 'lobby') return;
    for (let i = nemDepRoom.players.length - 1; i >= 0; i--) {
      if (nemDepRoom.players[i]?.isBot) {
        nemDepRoom.players[i] = null;
        broadcastNemDepState();
        return;
      }
    }
  });

  socket.on('nemdep:setBet', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId || nemDepRoom.phase !== 'lobby') return;
    const bet = Number(payload.bet) || 0;
    if (!NEMDEP_ALLOWED_BETS.has(bet)) return;
    nemDepRoom.entryBet = bet;
    broadcastNemDepState();
  });

  socket.on('nemdep:removeBot', () => {
    if (socket.authenticated !== true || !socket.telegramId || nemDepRoom.phase !== 'lobby') return;
    for (let i = nemDepRoom.players.length - 1; i >= 0; i--) {
      if (nemDepRoom.players[i]?.isBot) {
        nemDepRoom.players[i] = null;
        broadcastNemDepState();
        return;
      }
    }
  });

  socket.on('nemdep:addBot', () => {
    if (socket.authenticated !== true || !socket.telegramId || nemDepRoom.phase !== 'lobby') return;
    const emptyIdx = nemDepRoom.players.findIndex((p) => !p);
    if (emptyIdx === -1) return;
    const petCat = PET_CATALOG[Math.floor(Math.random() * PET_CATALOG.length)];
    nemDepRoom.players[emptyIdx] = {
      id: `bot_nemdep_${Date.now()}`,
      name: `Bot ${petCat.name.split(' ')[0]}`,
      petId: petCat.id,
      petName: petCat.name,
      spriteUrl: petCat.spriteUrl,
      spriteRows: petCat.spriteRows || 6,
      isBot: true,
      hp: 200,
      doubleLeft: 1,
      goldLeft: 1,
    };
    broadcastNemDepState();
  });

  socket.on('nemdep:removeBot', () => {
    if (socket.authenticated !== true || !socket.telegramId || nemDepRoom.phase !== 'lobby') return;
    for (let i = nemDepRoom.players.length - 1; i >= 0; i--) {
      if (nemDepRoom.players[i]?.isBot) {
        nemDepRoom.players[i] = null;
        broadcastNemDepState();
        return;
      }
    }
  });

  socket.on('nemdep:leave', () => {
    if (!socket.telegramId) return;
    const tid = String(socket.telegramId);
    const idx = nemDepRoom.players.findIndex((p) => p && String(p.id) === tid);
    if (idx !== -1) {
      if (nemDepRoom.phase === 'playing') {
        finishNemDepMatch(idx === 0 ? 1 : 0);
      } else {
        nemDepRoom.players[idx] = null;
        if (nemDepRoom.players[0]?.isBot && !nemDepRoom.players[1]) nemDepRoom.players[0] = null;
        if (nemDepRoom.players[1]?.isBot && !nemDepRoom.players[0]) nemDepRoom.players[1] = null;
      }
      const name = onlineUsers.get(socket.id)?.name || 'Khán giả';
      nemDepRoom.spectators.set(tid, { id: tid, name });
      broadcastNemDepState();
    }
  });

  socket.on('nemdep:start', async () => {
    if (socket.authenticated !== true || !socket.telegramId || nemDepRoom.phase !== 'lobby') return;
    if (!nemDepRoom.players[0] || !nemDepRoom.players[1]) {
      return socket.emit('baucua:error', { message: 'Cần đủ 2 đấu thủ (hoặc thêm Bot) để bắt đầu!' });
    }
    const bet = nemDepRoom.entryBet;
    let pot = 0;
    const humans = nemDepRoom.players.filter((p) => !p.isBot);
    if (bet > 0 && humans.length > 0) {
      const debited = [];
      for (const h of humans) {
        await ensureGameWallet(h.id);
        const res = await pool.query(`
          UPDATE game_wallets SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
          WHERE telegram_id = $1 AND balance >= $2
          RETURNING balance, matches_won AS "matchesWon"
        `, [h.id, bet]);
        if (res.rowCount === 0) {
          for (const prev of debited) {
            await pool.query('UPDATE game_wallets SET balance = balance + $2 WHERE telegram_id = $1', [prev.id, bet]);
          }
          return socket.emit('baucua:error', { message: `${h.name} không đủ ${formatCoinVi(bet)} Xu để vào ván!` });
        }
        debited.push(h);
        io.to(`myplaylist:${h.id}`).emit('baucua:wallet', {
          telegramId: h.id,
          balance: Math.max(0, Number(res.rows[0]?.balance) || 0),
          matchesWon: Number(res.rows[0]?.matchesWon) || 0,
        });
      }
      pot = bet * 2;
    }
    nemDepRoom.pot = pot;
    nemDepRoom.phase = 'playing';
    nemDepRoom.lastWinner = null;
    nemDepRoom.turnIndex = Math.random() < 0.5 ? 0 : 1;
    nemDepRoom.wind = randomNemDepWind();
    for (const p of nemDepRoom.players) {
      p.hp = 200;
      p.doubleLeft = 1;
      p.goldLeft = 1;
    }
    scheduleNemDepTurn();
  });

  socket.on('nemdep:throw', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId || nemDepRoom.phase !== 'playing') return;
    const tid = String(socket.telegramId);
    const idx = nemDepRoom.players.findIndex((p) => p && String(p.id) === tid);
    if (idx === -1 || idx !== nemDepRoom.turnIndex) return;
    executeNemDepThrow(idx, payload.vx, payload.vy, payload.skill || null);
  });

  socket.on('nemdep:petChat', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    const tid = String(socket.telegramId);
    const idx = nemDepRoom.players.findIndex((p) => p && String(p.id) === tid);
    if (idx === -1) return;
    const text = String(payload.text || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 45);
    if (!text) return;
    io.to(NEMDEP_ROOM).emit('nemdep:petBubble', {
      slotIdx: idx,
      name: nemDepRoom.players[idx].name,
      text,
      sentAt: Date.now(),
    });
  });

  socket.on('nemdep:publicChat', (payload = {}) => {
    if (socket.authenticated !== true || !socket.telegramId) return;
    const tid = String(socket.telegramId);
    const text = String(payload.text || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80);
    if (!text) return;
    const isPlayer = nemDepRoom.players.some((p) => p && String(p.id) === tid);
    const senderName = onlineUsers.get(socket.id)?.name || 'Người chơi';
    const msg = {
      id: nemDepRoom.nextChatId++,
      senderName,
      text,
      isPlayer,
      sentAt: Date.now(),
    };
    nemDepRoom.chatMessages.push(msg);
    if (nemDepRoom.chatMessages.length > 30) nemDepRoom.chatMessages.shift();
    io.to(NEMDEP_ROOM).emit('nemdep:chatMsg', msg);
  });

  // ==================== CỜ CÁ NGỰA PET SOCKET HANDLERS ====================
  socket.on('cangua:joinLobby', () => {
    socket.join(CANGUA_LOBBY_ROOM);
    socket.emit('cangua:lobby', buildCanGuaLobbyPayload());
    if (socket.telegramId) {
      const tid = String(socket.telegramId);
      // Nếu người chơi vừa reconnect vào ván đang chơi mà ghế bị chuyển sang Bot tạm thời -> khôi phục quyền điều khiển
      for (const tbl of canguaTables.values()) {
        if (tbl.phase === 'playing') {
          const dcSeat = tbl.seats.find((s) => s.disconnectedPlayerId === tid);
          if (dcSeat) {
            dcSeat.playerId = tid;
            dcSeat.playerName = dcSeat.disconnectedName || String(dcSeat.playerName || '').replace(/(\s*\(Bot\))+$/g, '').trim();
            dcSeat.isBot = false;
            delete dcSeat.disconnectedPlayerId;
            delete dcSeat.disconnectedName;
            socket.join(getCanGuaTableRoom(tbl.id));
            broadcastCanGuaTable(tbl);
            return;
          }
        }
      }
      const cur = findCanGuaTableByUser(tid);
      if (cur) {
        socket.join(getCanGuaTableRoom(cur.id));
        socket.emit('cangua:tableState', buildCanGuaTablePayload(cur));
      }
    }
  });

  socket.on('cangua:createTable', (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    if (!bauCuaGameEnabled) return socket.emit('baucua:error', { message: 'Game đang tạm khóa bởi Owner.' });
    if (findCanGuaTableByUser(auth.telegramId)) {
      return socket.emit('baucua:error', { message: 'Bạn đang ở trong một bàn Cờ Cá Ngựa khác.' });
    }
    const bet = Math.max(0, Math.min(2000, Math.round(Number(payload.bet) || 0)));
    const mode = payload.mode === 'fast' ? 'fast' : 'classic';
    const id = String(canguaNextTableSeq++);
    const pets = pick4RandomPets();
    const seats = CANGUA_COLORS.map((color, idx) => createCanGuaSeat(idx, color, pets[idx]));
    seats[0].playerId = auth.telegramId;
    seats[0].playerName = auth.name;
    seats[0].ready = true;

    const table = {
      id,
      hostId: auth.telegramId,
      hostName: auth.name,
      bet,
      mode,
      phase: 'waiting',
      pot: 0,
      turnIndex: 0,
      diceValue: 0,
      canRoll: false,
      canMove: false,
      consecutiveSixes: 0,
      validMoves: [],
      winnerSeatIndex: null,
      seats,
      spectators: new Map(),
      chatMessages: [],
      turnTimer: null,
    };
    canguaTables.set(id, table);
    socket.join(getCanGuaTableRoom(id));
    broadcastCanGuaTable(table);
  });

  socket.on('cangua:joinTable', (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    if (!bauCuaGameEnabled) return socket.emit('baucua:error', { message: 'Game đang tạm khóa bởi Owner.' });
    const table = canguaTables.get(String(payload.tableId || ''));
    if (!table) return socket.emit('baucua:error', { message: 'Bàn chơi không tồn tại.' });
    if (table.phase !== 'waiting') return socket.emit('baucua:error', { message: 'Bàn đã bắt đầu, bạn có thể vào xem!' });
    if (findCanGuaTableByUser(auth.telegramId)) {
      socket.join(getCanGuaTableRoom(table.id));
      socket.emit('cangua:tableState', buildCanGuaTablePayload(table));
      return;
    }
    const emptySeat = table.seats.find((s) => !s.playerId);
    if (!emptySeat) return socket.emit('baucua:error', { message: 'Bàn đã đủ 4 nhà!' });
    emptySeat.playerId = auth.telegramId;
    emptySeat.playerName = auth.name;
    emptySeat.isBot = false;
    emptySeat.ready = false;
    socket.join(getCanGuaTableRoom(table.id));
    broadcastCanGuaTable(table);
  });

  socket.on('cangua:spectate', (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const table = canguaTables.get(String(payload.tableId || ''));
    if (!table) return socket.emit('baucua:error', { message: 'Bàn chơi không tồn tại.' });
    removeUserFromCanGua(auth.telegramId);
    table.spectators.set(auth.telegramId, { id: auth.telegramId, name: auth.name });
    socket.join(getCanGuaTableRoom(table.id));
    broadcastCanGuaTable(table);
  });

  socket.on('cangua:leave', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const cur = findCanGuaTableByUser(auth.telegramId);
    if (cur) socket.leave(getCanGuaTableRoom(cur.id));
    surrenderAndLeaveCanGua(auth.telegramId);
  });

  socket.on('cangua:addBot', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const table = findCanGuaTableByUser(auth.telegramId);
    if (!table || table.phase !== 'waiting' || table.hostId !== auth.telegramId) return;
    const emptySeat = table.seats.find((s) => !s.playerId);
    if (!emptySeat) return;
    emptySeat.playerId = `bot_${table.id}_${emptySeat.seatIndex}`;
    emptySeat.playerName = `Bot ${emptySeat.pet.name.split(' ')[0]}`;
    emptySeat.isBot = true;
    emptySeat.ready = true;
    broadcastCanGuaTable(table);
  });

  socket.on('cangua:removeBot', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const table = findCanGuaTableByUser(auth.telegramId);
    if (!table || table.phase !== 'waiting' || table.hostId !== auth.telegramId) return;
    const botSeats = table.seats.filter((s) => s.playerId && s.isBot);
    if (!botSeats.length) return;
    const lastBot = botSeats[botSeats.length - 1];
    lastBot.playerId = null;
    lastBot.playerName = '';
    lastBot.isBot = false;
    lastBot.ready = false;
    broadcastCanGuaTable(table);
  });

  socket.on('cangua:ready', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const table = findCanGuaTableByUser(auth.telegramId);
    if (!table || table.phase !== 'waiting') return;
    const seat = table.seats.find((s) => s.playerId === auth.telegramId);
    if (!seat || seat.isBot) return;
    seat.ready = !seat.ready;
    broadcastCanGuaTable(table);
  });

  socket.on('cangua:start', async () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const table = findCanGuaTableByUser(auth.telegramId);
    if (!table || table.phase !== 'waiting' || table.hostId !== auth.telegramId) return;
    const activeSeats = table.seats.filter((s) => s.playerId);
    if (activeSeats.length < 2) {
      return socket.emit('baucua:error', { message: 'Cần ít nhất 2 nhà (hoặc bấm +Bot) để bắt đầu!' });
    }
    if (activeSeats.some((s) => !s.isBot && s.playerId !== table.hostId && !s.ready)) {
      return socket.emit('baucua:error', { message: 'Vẫn còn người chơi chưa bấm Sẵn sàng!' });
    }

    const humans = activeSeats.filter((s) => !s.isBot);
    let pot = 0;
    if (table.bet > 0 && humans.length > 0) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const hs of humans) {
          await ensureGameWallet(hs.playerId, client);
          const upd = await client.query(
            'UPDATE game_wallets SET balance = balance - $2, updated_at = NOW() WHERE telegram_id = $1 AND balance >= $2 RETURNING balance, matches_won',
            [hs.playerId, table.bet]
          );
          if (!upd.rows.length) {
            throw new Error(`INSUFFICIENT:${hs.playerName}`);
          }
          pot += table.bet;
          io.to(`myplaylist:${hs.playerId}`).emit('baucua:wallet', {
            telegramId: hs.playerId,
            balance: Number(upd.rows[0].balance),
            matchesWon: Number(upd.rows[0].matches_won || 0),
          });
        }
        await client.query('COMMIT');
      } catch (err) {
        try { await client.query('ROLLBACK'); } catch (_) {}
        const msg = String(err.message || '');
        if (msg.startsWith('INSUFFICIENT:')) {
          return socket.emit('baucua:error', { message: `${msg.slice(13)} không đủ ${table.bet} Xu!` });
        }
        return socket.emit('baucua:error', { message: 'Không thể trừ Xu tạo ván Cờ Cá Ngựa.' });
      } finally {
        client.release();
      }
    }

    const pets = pick4RandomPets();
    table.seats.forEach((s, idx) => {
      s.pet = pets[idx];
      if (s.playerId) {
        initCanGuaPieces(s, table.mode);
      } else {
        s.pieces = [];
      }
    });

    table.pot = pot;
    table.phase = 'playing';
    table.turnIndex = activeSeats[0].seatIndex;
    table.diceValue = 0;
    table.consecutiveSixes = 0;
    table.canRoll = true;
    table.canMove = false;
    table.validMoves = [];
    table.winnerSeatIndex = null;
    scheduleCanGuaTurn(table);
    broadcastCanGuaTable(table);
  });

  socket.on('cangua:roll', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const table = findCanGuaTableByUser(auth.telegramId);
    if (!table || table.phase !== 'playing') return;
    const seat = table.seats.find((s) => s.playerId === auth.telegramId);
    if (!seat) return;
    performCanGuaRoll(table, seat.seatIndex);
  });

  socket.on('cangua:move', (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const table = findCanGuaTableByUser(auth.telegramId);
    if (!table || table.phase !== 'playing') return;
    const seat = table.seats.find((s) => s.playerId === auth.telegramId);
    if (!seat) return;
    performCanGuaMove(table, seat.seatIndex, Number(payload.pieceIndex), payload.moveId ? String(payload.moveId) : null);
  });

  socket.on('cangua:chat', (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const table = findCanGuaTableByUser(auth.telegramId);
    if (!table) return;
    const text = String(payload.text || '').trim().slice(0, 160);
    if (!text) return;
    const msg = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      senderId: auth.telegramId,
      senderName: auth.name,
      text,
      isSpectator: table.spectators.has(auth.telegramId),
      at: Date.now(),
    };
    table.chatMessages.push(msg);
    if (table.chatMessages.length > 40) table.chatMessages.shift();
    io.to(getCanGuaTableRoom(table.id)).emit('cangua:chatMessage', msg);
  });

  // ==================== TRANH QUẢ LÀNG QUÊ SOCKET HANDLERS ====================
  // ==================== TRUYỀN BOM HẸN GIỜ ====================
  socket.on('bomb:getLobby', () => {
    socket.join('bomb:lobby');
    socket.emit('bomb:lobby', { rooms: getBombLobbyList() });
    if (socket.telegramId) {
      const activeRoom = findBombRoomByUser(socket.telegramId);
      if (activeRoom) {
        socket.join(`bomb:room:${activeRoom.id}`);
        socket.emit('bomb:state', getBombRoomPublicState(activeRoom));
      }
    }
  });

  socket.on('bomb:createRoom', (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    if (!bauCuaGameEnabled) return socket.emit('baucua:error', { message: 'Game đang tạm khóa bởi Owner.' });
    if (findBombRoomByUser(auth.telegramId)) return socket.emit('baucua:error', { message: 'Bạn đang ở trong 1 phòng Truyền Bom rồi!' });
    const petCat = PET_CATALOG_MAP.get(String(payload.petId || '')) || PET_CATALOG[0];
    const room = createBombRoom(auth.telegramId, auth.name, payload.maxPlayers, payload.bet, petCat);
    socket.join(`bomb:room:${room.id}`);
    broadcastBombRoom(room);
    broadcastBombLobby();
  });

  socket.on('bomb:joinRoom', (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const room = bombRooms.get(String(payload.roomId || ''));
    if (!room) return socket.emit('baucua:error', { message: 'Phòng không tồn tại!' });
    socket.join(`bomb:room:${room.id}`);
    const tid = String(auth.telegramId);
    if (payload.spectate || room.phase !== 'lobby' || room.players.size >= room.maxPlayers) {
      if (!room.players.has(tid)) room.spectators.set(tid, { id: tid, name: auth.name || 'Khán giả' });
    } else if (!room.players.has(tid)) {
      room.spectators.delete(tid);
      const petCat = PET_CATALOG_MAP.get(String(payload.petId || '')) || PET_CATALOG[0];
      room.players.set(tid, createBombPlayer({ id: tid, name: auth.name, petCat, isBot: false, ready: false }));
    }
    broadcastBombRoom(room);
    broadcastBombLobby();
  });

  socket.on('bomb:selectPet', (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const room = findBombRoomByUser(auth.telegramId);
    if (!room || room.phase !== 'lobby') return;
    const p = room.players.get(String(auth.telegramId));
    const pet = PET_CATALOG_MAP.get(String(payload.petId || ''));
    if (!p || !pet) return;
    p.petId = pet.id;
    p.petName = pet.name;
    p.spriteUrl = pet.spriteUrl;
    p.spriteRows = pet.spriteRows || 6;
    broadcastBombRoom(room);
  });

  socket.on('bomb:addBot', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const room = findBombRoomByUser(auth.telegramId);
    if (!room || room.phase !== 'lobby' || room.hostId !== String(auth.telegramId)) return;
    if (room.players.size >= room.maxPlayers) return;
    const pet = PET_CATALOG[Math.floor(Math.random() * PET_CATALOG.length)];
    const botId = `bot_bomb_${Date.now()}_${Math.floor(Math.random() * 999)}`;
    room.players.set(botId, createBombPlayer({
      id: botId,
      name: `Bot ${pet.name.split(' ')[0]}`,
      petCat: pet,
      isBot: true,
      ready: true,
    }));
    broadcastBombRoom(room);
    broadcastBombLobby();
  });

  socket.on('bomb:removeBot', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const room = findBombRoomByUser(auth.telegramId);
    if (!room || room.phase !== 'lobby' || room.hostId !== String(auth.telegramId)) return;
    const bots = Array.from(room.players.values()).filter((p) => p.isBot);
    if (!bots.length) return;
    room.players.delete(bots[bots.length - 1].id);
    broadcastBombRoom(room);
    broadcastBombLobby();
  });

  socket.on('bomb:ready', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const room = findBombRoomByUser(auth.telegramId);
    if (!room || room.phase !== 'lobby') return;
    const p = room.players.get(String(auth.telegramId));
    if (!p || p.isBot) return;
    p.ready = !p.ready;
    broadcastBombRoom(room);
  });

  socket.on('bomb:start', async () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const room = findBombRoomByUser(auth.telegramId);
    if (!room || room.phase !== 'lobby' || room.hostId !== String(auth.telegramId)) return;
    if (room.players.size < 2) {
      return socket.emit('baucua:error', { message: 'Cần ít nhất 2 người (hoặc thêm Bot) để bắt đầu!' });
    }
    const players = Array.from(room.players.values());
    if (players.some((p) => !p.ready)) {
      return socket.emit('baucua:error', { message: 'Vẫn còn người chơi chưa Sẵn sàng!' });
    }
    const humans = players.filter((p) => !p.isBot);
    let pot = 0;
    if (room.bet > 0 && humans.length > 0) {
      const debited = [];
      for (const h of humans) {
        await ensureGameWallet(h.id);
        const res = await pool.query(`
          UPDATE game_wallets SET balance = balance - $2, updated_at = CURRENT_TIMESTAMP
          WHERE telegram_id = $1 AND balance >= $2
          RETURNING balance, matches_won AS "matchesWon"
        `, [h.id, room.bet]);
        if (res.rowCount === 0) {
          for (const prev of debited) {
            await pool.query('UPDATE game_wallets SET balance = balance + $2 WHERE telegram_id = $1', [prev.id, room.bet]);
          }
          return socket.emit('baucua:error', { message: `${h.name} không đủ ${formatCoinVi(room.bet)} Xu để vào ván!` });
        }
        debited.push(h);
        io.to(`myplaylist:${h.id}`).emit('baucua:wallet', {
          telegramId: h.id,
          balance: Math.max(0, Number(res.rows[0]?.balance) || 0),
          matchesWon: Number(res.rows[0]?.matchesWon) || 0,
        });
      }
      pot = room.bet * humans.length;
    }

    room.pot = pot;
    room.phase = 'playing';
    room.winner = null;
    room.lastPayout = 0;
    const n = players.length;
    players.forEach((p, idx) => {
      const ang = (idx / n) * Math.PI * 2;
      p.alive = true;
      p.x = BOMB_W / 2 + Math.cos(ang) * 165;
      p.y = BOMB_H / 2 + Math.sin(ang) * 115;
      p.vx = 0; p.vy = 0; p.kvx = 0; p.kvy = 0;
      p.inputX = 0; p.inputY = 0;
      p.dashUntil = 0; p.dashCooldownUntil = 0;
      p.immuneUntil = 0; p.boostUntil = 0; p.stunUntil = 0; p.slowUntil = 0;
      p.hasReflectShield = false; p.lastPasserId = null; p.noReturnUntil = 0;
    });
    room.powerups = []; room.nextPowerupAt = Date.now() + 4500;
    startBombRound(room, Date.now());
    clearInterval(room.tickTimer);
    room.tickTimer = setInterval(() => tickBombRoom(room), 50);
    broadcastBombRoom(room);
    broadcastBombLobby();
  });

  socket.on('bomb:input', (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const room = findBombRoomByUser(auth.telegramId);
    if (!room || room.phase !== 'playing') return;
    const p = room.players.get(String(auth.telegramId));
    if (!p || !p.alive) return;
    let vx = Number(payload.vx) || 0;
    let vy = Number(payload.vy) || 0;
    const mag = Math.hypot(vx, vy);
    if (mag > 1) { vx /= mag; vy /= mag; }
    p.inputX = vx;
    p.inputY = vy;
  });

  socket.on('bomb:dash', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const room = findBombRoomByUser(auth.telegramId);
    if (!room || room.phase !== 'playing') return;
    const p = room.players.get(String(auth.telegramId));
    if (!p || !p.alive) return;
    const now = Date.now();
    if (now < p.dashCooldownUntil) return;
    p.dashUntil = now + 220;
    p.dashCooldownUntil = now + 1800;

    io.to(`bomb:room:${room.id}`).emit('bomb:vfx', { type: 'dash', x: p.x, y: p.y });
    if (room.bombHolderId === p.id && now >= room.passImmuneUntil && now >= p.stunUntil) {
      const alive = Array.from(room.players.values()).filter((x) => x.alive);
      let target = null;
      let minD = 72;
      for (const t of alive) {
        if (t.id === p.id) continue;
        const d = Math.hypot(t.x - p.x, t.y - p.y);
        if (d < minD) { minD = d; target = t; }
      }
      if (target) passBombTo(room, p, target, now, alive.length);
    }
  });

  socket.on('bomb:chat', (payload = {}) => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const room = findBombRoomByUser(auth.telegramId);
    if (!room) return;
    const text = String(payload.text || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80);
    if (!text) return;
    const msg = {
      id: room.nextChatId++,
      senderName: auth.name || 'Người chơi',
      text,
      sentAt: Date.now(),
    };
    room.chatMessages.push(msg);
    if (room.chatMessages.length > 30) room.chatMessages.shift();
    io.to(`bomb:room:${room.id}`).emit('bomb:chatMsg', msg);
  });

  socket.on('bomb:leaveRoom', () => {
    const auth = getBumperSocketAuth(socket);
    if (!auth) return;
    const room = findBombRoomByUser(auth.telegramId);
    if (!room) return;
    const tid = String(auth.telegramId);
    socket.leave(`bomb:room:${room.id}`);
    room.spectators.delete(tid);
    room.players.delete(tid);
    const humansLeft = Array.from(room.players.values()).filter((p) => !p.isBot);
    if (humansLeft.length === 0) {
      clearInterval(room.tickTimer);
      clearTimeout(room.resetTimer);
      bombRooms.delete(room.id);
    } else {
      if (room.hostId === tid) room.hostId = humansLeft[0].id;
      broadcastBombRoom(room);
    }
    broadcastBombLobby();
    socket.emit('bomb:left');
  });

  // ==================== SINDES CO-OP SOCKET HANDLERS ====================
  socket.on('sindes:getLobby', async () => {
    socket.join('sindes:lobby');
    socket.emit('sindes:lobby', { rooms: getSindesLobbyList() });
    socket.emit('sindes:leaderboard', { rows: await getSindesLeaderboard() });
  });

  socket.on('sindes:createRoom', () => {
    const auth = getBumperSocketAuth(socket) || { telegramId: `guest_${socket.id}`, name: 'Khách' };
    if (findSindesRoomByUser(auth.telegramId)) removeUserFromSindes(auth.telegramId);
    const id = String(nextSindesRoomId++);
    const room = {
      id,
      hostId: String(auth.telegramId),
      hostName: auth.name || 'Chiến binh',
      phase: 'select',
      wave: 1,
      zoneIndex: 0,
      players: new Map(),
      monsters: [],
      projectiles: [],
      drops: [],
      tickTimer: null,
      boonTimer: null,
    };
    room.players.set(String(auth.telegramId), createSindesPlayer(auth.telegramId, auth.name));
    sindesRooms.set(id, room);
    socket.join(`sindes:room:${id}`);
    socket.emit('sindes:joined', { roomId: id, myId: String(auth.telegramId) });
    broadcastSindesRoom(room);
    broadcastSindesLobby();
  });

  socket.on('sindes:joinRoom', (payload = {}) => {
    const auth = getBumperSocketAuth(socket) || { telegramId: `guest_${socket.id}`, name: 'Khách' };
    const room = sindesRooms.get(String(payload.roomId || ''));
    if (!room) return socket.emit('sindes:error', { message: 'Phòng không tồn tại hoặc đã đóng!' });
    if (room.players.size >= 4 && !room.players.has(String(auth.telegramId))) {
      return socket.emit('sindes:error', { message: 'Phòng đã đủ 4 người!' });
    }
    if (!room.players.has(String(auth.telegramId))) {
      room.players.set(String(auth.telegramId), createSindesPlayer(auth.telegramId, auth.name));
    }
    socket.join(`sindes:room:${room.id}`);
    socket.emit('sindes:joined', { roomId: room.id, myId: String(auth.telegramId) });
    broadcastSindesRoom(room);
    broadcastSindesLobby();
  });

  socket.on('sindes:selectHero', (payload = {}) => {
    const auth = getBumperSocketAuth(socket) || { telegramId: `guest_${socket.id}`, name: 'Khách' };
    const room = findSindesRoomByUser(auth.telegramId);
    if (!room) return;
    const p = room.players.get(String(auth.telegramId));
    const heroId = SINDES_HEROES[String(payload.heroId || '')] ? String(payload.heroId) : 'kael';
    if (!p) return;
    applySindesHeroStats(p, heroId);
    if (room.phase === 'select' && room.hostId === p.id) {
      room.phase = 'playing';
      spawnSindesWave(room, 1);
      clearInterval(room.tickTimer);
      room.tickTimer = setInterval(() => tickSindesRoom(room), 33);
    }
    broadcastSindesRoom(room);
    broadcastSindesLobby();
  });

  socket.on('sindes:input', (payload = {}) => {
    const auth = getBumperSocketAuth(socket) || { telegramId: `guest_${socket.id}` };
    const room = findSindesRoomByUser(auth.telegramId);
    if (!room || (room.phase !== 'playing' && room.phase !== 'transition')) return;
    const p = room.players.get(String(auth.telegramId));
    if (!p || !p.alive) return;
    let vx = Number(payload.vx) || 0;
    let vy = Number(payload.vy) || 0;
    const m = Math.hypot(vx, vy);
    if (m > 1) { vx /= m; vy /= m; }
    p.inputX = vx;
    p.inputY = vy;
    if (m > 0.1) { p.aimX = vx; p.aimY = vy; }
  });

  socket.on('sindes:action', (payload = {}) => {
    const auth = getBumperSocketAuth(socket) || { telegramId: `guest_${socket.id}` };
    const room = findSindesRoomByUser(auth.telegramId);
    if (!room || room.phase !== 'playing') return;
    const p = room.players.get(String(auth.telegramId));
    if (!p || !p.alive || !p.heroId) return;
    const cfg = SINDES_HEROES[p.heroId] || SINDES_HEROES.kael;
    const now = Date.now();
    const act = String(payload.type || '');
    const ax = Number.isFinite(Number(payload.aimX)) ? Number(payload.aimX) : p.aimX;
    const ay = Number.isFinite(Number(payload.aimY)) ? Number(payload.aimY) : p.aimY;
    const al = Math.hypot(ax, ay) || 1;
    const dx = ax / al;
    const dy = ay / al;
    if (Math.abs(dx) > 0.1) p.facing = dx >= 0 ? 1 : -1;

    if (act === 'shield') {
      if (now < p.shieldCdUntil) return;
      p.shieldCdUntil = now + cfg.shieldCd * p.cdMult;
      p.shieldUntil = now + 3000;
      io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'shield', heroId: p.heroId, x: p.x, y: p.y });
      if (p.thornsShield) {
        io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'thorns', heroId: p.heroId, x: p.x, y: p.y });
        for (const m of room.monsters) {
          const md = Math.hypot(m.x - p.x, m.y - p.y);
          if (md <= 115 + m.r) {
            const nx = (m.x - p.x) / (md || 1);
            const ny = (m.y - p.y) / (md || 1);
            damageSindesMonster(room, m, cfg.dmg * 1.4 * p.dmgMult, p, nx * 300, ny * 300, now);
          }
        }
      }
    } else if (act === 'dash') {
      if (now < p.dashCdUntil) return;
      p.dashCdUntil = now + cfg.dashCd * p.cdMult;
      p.dashUntil = now + 185;
      p.dashVx = dx * (p.speed * 2.75);
      p.dashVy = dy * (p.speed * 2.75);
      p.kvx = 0; p.kvy = 0;
      const ox = p.x, oy = p.y;
      io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'dash', heroId: p.heroId, x: p.x, y: p.y, dx, dy });
      if (p.dashBomb) {
        io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'explode', heroId: p.heroId, x: ox, y: oy });
        for (const m of room.monsters) {
          if (Math.hypot(m.x - ox, m.y - oy) <= 95 + m.r) {
            damageSindesMonster(room, m, cfg.dmg * 1.3 * p.dmgMult, p, dx * 200, dy * 200, now);
          }
        }
      }
    } else if (act === 'atk') {
      if (now < p.atkCdUntil) return;
      const isCharged = Boolean(payload.charged);
      p.atkCdUntil = now + cfg.atkCd * p.cdMult;
      p.atkAnimUntil = now + (isCharged ? 340 : 260);
      const dmg = cfg.dmg * p.dmgMult * (isCharged ? 1.8 : 1);
      if (p.heroId === 'kael' || p.heroId === 'leon') {
        if (isCharged) {
          const aimAng = Math.atan2(dy, dx);
          p.kvx += dx * 280;
          p.kvy += dy * 280;
          io.to(`sindes:room:${room.id}`).emit('sindes:vfx', {
            type: 'chargedCone', heroId: p.heroId, x: p.x + dx * 68, y: p.y + dy * 68, dx, dy,
          });
          for (const m of room.monsters) {
            const md = Math.hypot(m.x - p.x, m.y - p.y);
            if (md <= 165 + m.r) {
              const mang = Math.atan2(m.y - p.y, m.x - p.x);
              let diff = mang - aimAng;
              while (diff > Math.PI) diff -= Math.PI * 2;
              while (diff < -Math.PI) diff += Math.PI * 2;
              if (Math.abs(diff) <= 0.92) {
                const nx = (m.x - p.x) / (md || 1);
                const ny = (m.y - p.y) / (md || 1);
                damageSindesMonster(room, m, dmg, p, nx * 360, ny * 360, now);
              }
            }
          }
        } else {
          const ax = p.x + dx * 42;
          const ay = p.y + dy * 42;
          io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'atk', heroId: p.heroId, x: ax, y: ay, dx, dy });
          for (const m of room.monsters) {
            if (Math.hypot(m.x - ax, m.y - ay) <= 56 + m.r) {
              damageSindesMonster(room, m, dmg, p, dx * 210, dy * 210, now);
            }
          }
        }
      } else {
        io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: isCharged ? 'chargedShot' : 'atk', heroId: p.heroId, x: p.x + dx * 24, y: p.y + dy * 24, dx, dy });
        room.projectiles.push({
          id: nextSindesEntityId++, ownerId: p.id, heroId: p.heroId, kind: isCharged ? 'sk1' : 'atk',
          chargedSplash: isCharged,
          x: p.x + dx * 24, y: p.y + dy * 24, vx: dx * (isCharged ? 660 : 560), vy: dy * (isCharged ? 660 : 560), r: isCharged ? 18 : 14, dmg, ttl: now + 1500,
        });
      }
    } else if (act === 'sk1') {
      if (now < p.sk1CdUntil) return;
      p.sk1CdUntil = now + cfg.sk1Cd * p.cdMult;
      p.atkAnimUntil = now + 320;
      const dmg = cfg.dmg * 1.65 * p.dmgMult;
      if (p.heroId === 'lyra' || p.heroId === 'scarlett') {
        io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'sk1', heroId: p.heroId, x: p.x + dx * 26, y: p.y + dy * 26, dx, dy });
        const count = p.heroId === 'lyra' ? 5 : 4;
        const baseAng = Math.atan2(dy, dx);
        for (let k = 0; k < count; k++) {
          const ang = baseAng + (k - (count - 1) / 2) * 0.18;
          room.projectiles.push({
            id: nextSindesEntityId++, ownerId: p.id, heroId: p.heroId, kind: 'sk1',
            x: p.x + Math.cos(ang) * 20, y: p.y + Math.sin(ang) * 20,
            vx: Math.cos(ang) * 520, vy: Math.sin(ang) * 520, r: 14, dmg: dmg * 0.68, ttl: now + 1300,
          });
        }
      } else {
        if (p.heroId === 'leon') { p.kvx += dx * 520; p.kvy += dy * 520; }
        const cx = p.heroId === 'alaric' ? p.x + dx * 150 : p.x;
        const cy = p.heroId === 'alaric' ? p.y + dy * 150 : p.y;
        // Đồng bộ VFX đúng tại tâm (cx, cy) của hitbox (trước đó Alaric bị lệch 150px!)
        io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'sk1', heroId: p.heroId, x: cx, y: cy, dx, dy });
        for (const m of room.monsters) {
          if (Math.hypot(m.x - cx, m.y - cy) <= 105 + m.r) {
            damageSindesMonster(room, m, dmg, p, dx * 260, dy * 260, now);
          }
        }
      }
    } else if (act === 'ult') {
      if (now < p.ultCdUntil) return;
      p.ultCdUntil = now + cfg.ultCd * p.cdMult;
      p.atkAnimUntil = now + 420;
      const dmg = cfg.dmg * 3.1 * p.dmgMult;
      const cx = (p.heroId === 'alaric' || p.heroId === 'scarlett') ? p.x + dx * 170 : p.x;
      const cy = (p.heroId === 'alaric' || p.heroId === 'scarlett') ? p.y + dy * 170 : p.y;
      io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'ult', heroId: p.heroId, x: cx, y: cy, dx, dy });
      if (p.heroId === 'kael' || p.heroId === 'lyra') {
        room.projectiles.push({
          id: nextSindesEntityId++, ownerId: p.id, heroId: p.heroId, kind: 'ult', pierce: true, hitSet: new Set(),
          x: p.x + dx * 24, y: p.y + dy * 24, vx: dx * 480, vy: dy * 480, r: 42, dmg, ttl: now + 1600,
        });
      } else {
        for (const m of room.monsters) {
          const md = Math.hypot(m.x - cx, m.y - cy);
          // Đồng bộ bán kính hitbox 125px khớp 100% với đường kính VFX 250px!
          if (md <= 125 + m.r) {
            const nx = (m.x - cx) / (md || 1);
            const ny = (m.y - cy) / (md || 1);
            damageSindesMonster(room, m, dmg, p, nx * 320, ny * 320, now);
          }
        }
      }
    }
  });

  socket.on('sindes:chooseBoon', (payload = {}) => {
    const auth = getBumperSocketAuth(socket) || { telegramId: `guest_${socket.id}` };
    const room = findSindesRoomByUser(auth.telegramId);
    if (!room || room.phase !== 'boon') return;
    const p = room.players.get(String(auth.telegramId));
    if (!p || p.boonPicked) return;
    p.boonPicked = true;
    const bid = String(payload.boonId || '');
    if (bid === 'atk_up') p.dmgMult += 0.22;
    else if (bid === 'hp_up') { p.maxHp += 35; p.hp = Math.min(p.maxHp, p.hp + 40); }
    else if (bid === 'spd_up') p.speed = Math.round(p.speed * 1.18);
    else if (bid === 'cdr_up') p.cdMult = Math.max(0.45, p.cdMult * 0.82);
    else if (bid === 'vamp') p.vampHeal += 6;
    else if (bid === 'thorns_shield') p.thornsShield = true;
    else if (bid === 'dash_bomb') p.dashBomb = true;
    else if (bid === 'crit_up') p.critChance = Math.min(0.75, p.critChance + 0.25);

    const allPicked = Array.from(room.players.values()).every((x) => !x.heroId || x.boonPicked);
    if (allPicked) {
      clearTimeout(room.boonTimer);
      const cz = SINDES_ZONES[room.zoneIndex || 0] || SINDES_ZONES[0];
      room.phase = 'transition';
      room.transitionDeadline = Date.now() + 6000;
      io.to(`sindes:room:${room.id}`).emit('sindes:vfx', { type: 'gateOpen', heroId: 'alaric', x: cz.x2 - 90, y: 590 });
    }
    broadcastSindesRoom(room);
  });

  socket.on('sindes:leaveRoom', () => {
    const auth = getBumperSocketAuth(socket) || { telegramId: `guest_${socket.id}` };
    const room = findSindesRoomByUser(auth.telegramId);
    if (room) socket.leave(`sindes:room:${room.id}`);
    removeUserFromSindes(auth.telegramId);
  });

  socket.on('disconnect', (reason) => {
    console.log(`🔌 Socket disconnected: ${socket.id} | ${reason}`);

    removeOnlineUser(socket.id, true);
    if (socket.telegramId && bumperArenaState.spectators?.delete(String(socket.telegramId))) {
      broadcastBumperState();
    }
    setImmediate(broadcastPetHeavenVisitors);
    if (socket.telegramId) {
      removeBumperPlayer(String(socket.telegramId));
      removeUserFromCanGua(String(socket.telegramId));
      removeUserFromSindes(String(socket.telegramId));
    }
    removeUserFromSindes(`guest_${socket.id}`);

    if (socket.id === autoPlayControllerSocketId) {
      syncAutoPlayModeWithSongCount();
      broadcastState();

      console.log('🔄 Auto Play đã cập nhật controller sau khi Admin điều khiển thoát.');
    }
  });
});


const PORT = process.env.PORT || 3000;

async function startServer() {
  try {
    await initDatabase();
    await loadBauCuaGlobalState();
    await cleanupExpiredCommunityChatMessages();
    const communityChatCleanupTimer = setInterval(() => {
      cleanupExpiredCommunityChatMessages().catch(error => {
        console.error('❌ Community Chat cleanup error:', error);
      });
    }, COMMUNITY_CHAT_CLEANUP_INTERVAL_MS);
    communityChatCleanupTimer.unref();

    await loadSongsFromDatabase();
    syncAutoPlayModeWithSongCount();
    await loadBlockedSongsFromDatabase();

    server.listen(PORT, () => {
      console.log(`🚀 Server running on port ${PORT}`);
      console.log(`🎵 Songs loaded: ${songs.length}`);
      console.log(`🚫 Blacklist loaded: ${blockedSongs.length}`);
    });
  } catch (error) {
    console.error('❌ Không thể khởi động server:', error);
    process.exit(1);
  }
}

if (require.main === module) {
  startServer();
}

// Tắt server an toàn khi Render/deploy gửi SIGTERM (Render deploy)
function shutdown(signal) {
  console.log(`🛑 Nhận ${signal}, đang tắt server...`);
  if (bot) {
    try { bot.stop(signal); } catch (_) {}
  }
  server.close(() => process.exit(0));
  // Không chờ quá 5 giây nếu còn socket treo
  setTimeout(() => process.exit(0), 5000).unref();
}
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));

server.on('error', (error) => {
  console.error('❌ Lỗi HTTP server:', error);
  process.exit(1);
});

module.exports = {
  detectDeviceType,
  isAdmin,
  validateTelegramInitData,
  countCommunityChatCharacters,
  addOnlineUser,
  removeOnlineUser,
  getOnlineSummary,
  getOnlineDetails,
  onlineUsers,
  socketPresence,
  socketAuth,
  refreshRealtimeAdminPermission,
  isAuthenticatedSocketAdmin,
  isSocketOwnedByTelegramUser,
  logAdminAudit
};
