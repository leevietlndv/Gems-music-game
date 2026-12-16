(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TienLenRules = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SUITS = [
    { key: 'S', symbol: '♠', label: 'Bích', order: 0, isRed: false },
    { key: 'C', symbol: '♣', label: 'Chuồn', order: 1, isRed: false },
    { key: 'D', symbol: '♦', label: 'Rô', order: 2, isRed: true },
    { key: 'H', symbol: '♥', label: 'Cơ', order: 3, isRed: true },
  ];

  const RANKS = [
    { rank: 3, label: '3' },
    { rank: 4, label: '4' },
    { rank: 5, label: '5' },
    { rank: 6, label: '6' },
    { rank: 7, label: '7' },
    { rank: 8, label: '8' },
    { rank: 9, label: '9' },
    { rank: 10, label: '10' },
    { rank: 11, label: 'J' },
    { rank: 12, label: 'Q' },
    { rank: 13, label: 'K' },
    { rank: 14, label: 'A' },
    { rank: 15, label: '2' },
  ];

  const SUIT_MAP = Object.fromEntries(SUITS.map((s) => [s.key, s]));
  const RANK_MAP = Object.fromEntries(RANKS.map((r) => [r.label, r.rank]));

  const PENALTIES = {
    BLACK_TWO: 250,
    RED_TWO: 500,
    THREE_PAIR_SEQ: 500,
    FOUR_KIND: 750,
    FOUR_PAIR_SEQ: 1000,
  };

  function createDeck() {
    const deck = [];
    for (const r of RANKS) {
      for (const s of SUITS) {
        deck.push(`${r.label}${s.key}`);
      }
    }
    return deck;
  }

  function parseCard(cardId) {
    const str = String(cardId || '').trim().toUpperCase();
    if (str.length < 2) return null;
    const suitKey = str.slice(-1);
    const rankLabel = str.slice(0, -1);
    const suit = SUIT_MAP[suitKey];
    const rank = RANK_MAP[rankLabel];
    if (!suit || !rank) return null;
    return {
      id: `${rankLabel}${suitKey}`,
      rank,
      rankLabel,
      suitKey,
      suitOrder: suit.order,
      suitSymbol: suit.symbol,
      isRed: suit.isRed,
      score: rank * 4 + suit.order,
    };
  }

  function sortCards(cardIds) {
    const parsed = [];
    for (const id of cardIds || []) {
      const c = parseCard(id);
      if (c) parsed.push(c);
    }
    parsed.sort((a, b) => a.score - b.score);
    return parsed.map((c) => c.id);
  }

  function classifyCombo(cardIds) {
    if (!Array.isArray(cardIds) || cardIds.length === 0) return null;
    const parsed = [];
    const seen = new Set();
    for (const raw of cardIds) {
      const c = parseCard(raw);
      if (!c || seen.has(c.id)) return null;
      seen.add(c.id);
      parsed.push(c);
    }
    parsed.sort((a, b) => a.score - b.score);

    const n = parsed.length;
    const topCard = parsed[n - 1];

    if (n === 1) {
      return { type: 'single', length: 1, highScore: topCard.score, highRank: topCard.rank, cards: parsed.map((c) => c.id) };
    }

    const allSameRank = parsed.every((c) => c.rank === parsed[0].rank);
    if (n === 2 && allSameRank) {
      return { type: 'pair', length: 2, highScore: topCard.score, highRank: topCard.rank, cards: parsed.map((c) => c.id) };
    }
    if (n === 3 && allSameRank) {
      return { type: 'triple', length: 3, highScore: topCard.score, highRank: topCard.rank, cards: parsed.map((c) => c.id) };
    }
    if (n === 4 && allSameRank) {
      return { type: 'four_kind', length: 4, highScore: topCard.score, highRank: topCard.rank, cards: parsed.map((c) => c.id) };
    }

    // Sảnh (>= 3 lá liên tiếp, không chứa lá 2)
    if (n >= 3 && !parsed.some((c) => c.rank === 15)) {
      let isStraight = true;
      for (let i = 1; i < n; i++) {
        if (parsed[i].rank !== parsed[i - 1].rank + 1) {
          isStraight = false;
          break;
        }
      }
      if (isStraight) {
        return { type: 'straight', length: n, highScore: topCard.score, highRank: topCard.rank, cards: parsed.map((c) => c.id) };
      }
    }

    // Đôi thông (3 đôi thông = 6 lá, 4 đôi thông = 8 lá, không chứa 2)
    if ((n === 6 || n === 8) && !parsed.some((c) => c.rank === 15)) {
      let isDoubleSeq = true;
      for (let i = 0; i < n; i += 2) {
        if (parsed[i].rank !== parsed[i + 1].rank) {
          isDoubleSeq = false;
          break;
        }
        if (i >= 2 && parsed[i].rank !== parsed[i - 2].rank + 1) {
          isDoubleSeq = false;
          break;
        }
      }
      if (isDoubleSeq) {
        return {
          type: 'double_seq',
          pairCount: n / 2,
          length: n,
          highScore: topCard.score,
          highRank: topCard.rank,
          cards: parsed.map((c) => c.id),
        };
      }
    }

    return null;
  }

  function isChopCombo(combo) {
    if (!combo) return false;
    return combo.type === 'four_kind' || combo.type === 'double_seq';
  }

  function isPigCombo(combo) {
    if (!combo) return false;
    return (combo.type === 'single' || combo.type === 'pair') && combo.highRank === 15;
  }

  function canBeat(nextCardIds, topCardIds) {
    const nextCombo = classifyCombo(nextCardIds);
    if (!nextCombo) return { ok: false, reason: 'Tổ hợp bài không hợp lệ.' };

    if (!Array.isArray(topCardIds) || topCardIds.length === 0) {
      return { ok: true, combo: nextCombo, isChop: false };
    }

    const topCombo = classifyCombo(topCardIds);
    if (!topCombo) return { ok: true, combo: nextCombo, isChop: false };

    // Đè cùng loại
    if (nextCombo.type === topCombo.type && nextCombo.length === topCombo.length) {
      if (nextCombo.highScore > topCombo.highScore) {
        const isChop = isChopCombo(nextCombo) && isChopCombo(topCombo);
        return { ok: true, combo: nextCombo, isChop };
      }
      return { ok: false, reason: 'Bài đánh ra phải lớn hơn bài trên bàn!' };
    }

    // Luật chặt heo / chặt hàng Tiến Lên Miền Nam:
    // - 3 đôi thông chặt: 1 heo
    if (nextCombo.type === 'double_seq' && nextCombo.pairCount === 3) {
      if (topCombo.type === 'single' && topCombo.highRank === 15) {
        return { ok: true, combo: nextCombo, isChop: true };
      }
    }

    // - Tứ quý chặt: 1 heo, đôi heo, 3 đôi thông
    if (nextCombo.type === 'four_kind') {
      if (
        (topCombo.type === 'single' && topCombo.highRank === 15) ||
        (topCombo.type === 'pair' && topCombo.highRank === 15) ||
        (topCombo.type === 'double_seq' && topCombo.pairCount === 3)
      ) {
        return { ok: true, combo: nextCombo, isChop: true };
      }
    }

    // - 4 đôi thông chặt: 1 heo, đôi heo, 3 đôi thông, tứ quý
    if (nextCombo.type === 'double_seq' && nextCombo.pairCount === 4) {
      if (
        (topCombo.type === 'single' && topCombo.highRank === 15) ||
        (topCombo.type === 'pair' && topCombo.highRank === 15) ||
        (topCombo.type === 'double_seq' && topCombo.pairCount === 3) ||
        topCombo.type === 'four_kind'
      ) {
        return { ok: true, combo: nextCombo, isChop: true };
      }
    }

    return { ok: false, reason: 'Bộ bài chọn chưa chặt được bài trên bàn.' };
  }

  function getScaledPenalties(betAmount = 500) {
    const bet = Math.max(0, Math.floor(Number(betAmount) || 0));
    if (bet <= 0) {
      return {
        BLACK_TWO: 0,
        RED_TWO: 0,
        THREE_PAIR_SEQ: 0,
        FOUR_KIND: 0,
        FOUR_PAIR_SEQ: 0,
      };
    }
    return {
      BLACK_TWO: Math.max(5, Math.floor(bet * 0.5)),
      RED_TWO: bet,
      THREE_PAIR_SEQ: bet,
      FOUR_KIND: Math.floor(bet * 1.5),
      FOUR_PAIR_SEQ: bet * 2,
    };
  }

  function getChopPenaltyValue(combo, betAmount = 500) {
    if (!combo) return 0;
    const p = getScaledPenalties(betAmount);
    if (combo.type === 'single' && combo.highRank === 15) {
      const c = parseCard(combo.cards[0]);
      return c?.isRed ? p.RED_TWO : p.BLACK_TWO;
    }
    if (combo.type === 'pair' && combo.highRank === 15) {
      return combo.cards.reduce((sum, id) => {
        const c = parseCard(id);
        return sum + (c?.isRed ? p.RED_TWO : p.BLACK_TWO);
      }, 0);
    }
    if (combo.type === 'double_seq' && combo.pairCount === 3) return p.THREE_PAIR_SEQ;
    if (combo.type === 'four_kind') return p.FOUR_KIND;
    if (combo.type === 'double_seq' && combo.pairCount === 4) return p.FOUR_PAIR_SEQ;
    return 0;
  }

  function detectInstantWin(handIds) {
    if (!Array.isArray(handIds) || handIds.length !== 13) return null;
    const parsed = handIds.map(parseCard).filter(Boolean).sort((a, b) => a.score - b.score);
    if (parsed.length !== 13) return null;

    const rankCounts = new Map();
    for (const c of parsed) {
      rankCounts.set(c.rank, (rankCounts.get(c.rank) || 0) + 1);
    }

    // 1. Tứ quý 2
    if ((rankCounts.get(15) || 0) === 4) {
      return { code: 'FOUR_TWOS', label: 'Tứ quý 2' };
    }

    // 2. Sảnh rồng 3 -> A
    let hasDragon = true;
    for (let r = 3; r <= 14; r++) {
      if ((rankCounts.get(r) || 0) < 1) {
        hasDragon = false;
        break;
      }
    }
    if (hasDragon) {
      return { code: 'DRAGON_STRAIGHT', label: 'Sảnh rồng (3→A)' };
    }

    // 3. 5 đôi thông trở lên
    const pairRanks = [];
    for (const [r, cnt] of rankCounts.entries()) {
      if (r !== 15 && cnt >= 2) pairRanks.push(r);
    }
    pairRanks.sort((a, b) => a - b);
    let maxSeq = 0;
    let curSeq = 0;
    for (let i = 0; i < pairRanks.length; i++) {
      if (i === 0 || pairRanks[i] === pairRanks[i - 1] + 1) {
        curSeq += 1;
      } else {
        curSeq = 1;
      }
      if (curSeq > maxSeq) maxSeq = curSeq;
    }
    if (maxSeq >= 5) {
      return { code: 'FIVE_PAIR_SEQ', label: '5 đôi thông' };
    }

    // 4. 6 đôi bất kỳ
    let totalPairs = 0;
    for (const cnt of rankCounts.values()) {
      totalPairs += Math.floor(cnt / 2);
    }
    if (totalPairs >= 6) {
      return { code: 'SIX_PAIRS', label: '6 đôi' };
    }

    return null;
  }

  function calculateDeadwoodPenalty(handIds, betAmount = 500) {
    const p = getScaledPenalties(betAmount);
    if (p.RED_TWO <= 0) return { total: 0, details: [] };
    const parsed = (handIds || []).map(parseCard).filter(Boolean).sort((a, b) => a.score - b.score);
    if (parsed.length === 0) return { total: 0, details: [] };

    const details = [];
    let total = 0;
    const rankCounts = new Map();
    for (const c of parsed) {
      rankCounts.set(c.rank, (rankCounts.get(c.rank) || 0) + 1);
    }

    // Thối Heo (2)
    for (const c of parsed) {
      if (c.rank === 15) {
        const fee = c.isRed ? p.RED_TWO : p.BLACK_TWO;
        total += fee;
        details.push(`Thối ${c.id} (-${fee})`);
      }
    }

    // Thối Tứ quý (không tính tứ quý 2 vì đã xử tới trắng / thối 4 con 2)
    const fourRanks = new Set();
    for (const [r, cnt] of rankCounts.entries()) {
      if (r !== 15 && cnt === 4) {
        fourRanks.add(r);
        total += p.FOUR_KIND;
        details.push(`Thối Tứ quý (-${p.FOUR_KIND})`);
      }
    }

    // Thối 3/4 đôi thông (chỉ tính các rank >= 2 lá không trùng với tứ quý)
    const pairRanks = [];
    for (const [r, cnt] of rankCounts.entries()) {
      if (r !== 15 && cnt >= 2 && !fourRanks.has(r)) {
        pairRanks.push(r);
      }
    }
    pairRanks.sort((a, b) => a - b);
    let run = 0;
    for (let i = 0; i <= pairRanks.length; i++) {
      const contiguous = i < pairRanks.length && (i === 0 || pairRanks[i] === pairRanks[i - 1] + 1);
      if (contiguous) {
        run += 1;
      } else {
        if (run >= 4) {
          total += p.FOUR_PAIR_SEQ;
          details.push(`Thối 4 đôi thông (-${p.FOUR_PAIR_SEQ})`);
        } else if (run === 3) {
          total += p.THREE_PAIR_SEQ;
          details.push(`Thối 3 đôi thông (-${p.THREE_PAIR_SEQ})`);
        }
        run = i < pairRanks.length ? 1 : 0;
      }
    }

    return { total, details };
  }

  function pickLowestSingle(handIds) {
    const sorted = sortCards(handIds);
    return sorted.length > 0 ? [sorted[0]] : [];
  }

  return {
    PENALTIES,
    getScaledPenalties,
    createDeck,
    parseCard,
    sortCards,
    classifyCombo,
    isChopCombo,
    isPigCombo,
    canBeat,
    getChopPenaltyValue,
    detectInstantWin,
    calculateDeadwoodPenalty,
    pickLowestSingle,
  };
});
