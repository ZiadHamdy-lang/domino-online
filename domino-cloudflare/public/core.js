/* قواعد دومينو الحارة - نفس الملف بيشغّل اللعب ضد الكمبيوتر (في المتصفح) والأونلاين (في السيرفر) */
(function (root) {
'use strict';
const TILES = [];
for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) TILES.push([a, b]);
const BOTS = [['حسن', 'm'], ['سلمى', 'f'], ['كريم', 'm'], ['منى', 'f']];
const MAX_SPECS = 4;

function createDomino(opts) {
  const O = Object.assign({
    target: 101, botDelay: 1400, pickDelay: 800, awayLimit: 30000,
    nextDelay: 30000, revealDelay: 4500, redealDoubles: 5, redealSuit: 6, teamVote: false,
    now: () => Date.now(), rand: n => Math.floor(Math.random() * n)
  }, opts);
  const rand = O.rand;
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const teamCount = room => room.size === 3 ? 3 : 2;
  const team = (room, s) => room.size === 4 ? s % 2 : s;
  const need = room => room.size === 3 ? 9 : 7;
  const bot = i => ({ name: BOTS[i][0] + ' 🤖', gender: BOTS[i][1], bot: true, look: i });
  const people = room => room.seats.filter(p => p && !p.bot).concat(room.waiting, room.specs);
  const here = p => p.bot || p.online;
  // البوت بس، أو اللي النت فصل عنده، هو اللي بيتلعب مكانه. اللي بيفكر براحته
  const isAuto = (p, now) => p.bot || (!p.online && now - p.awayAt > O.awayLimit);
  const value = id => { const [a, b] = TILES[id]; return (a + b) * 10 + b; };

  function newRoom(code, size) {
    size = [2, 3, 4].includes(size) ? size : 2;
    return { code, size, seats: new Array(size).fill(null), waiting: [], specs: [], host: null, phase: 'lobby', target: O.target,
      match: 0, round: 0, scores: [], log: [], events: [], eventN: 0, result: null, rot: null, pile: null, takenBy: null, hands: null, nextPid: 0 };
  }
  function newPlayer(room, name, gender) {
    return { pid: ++room.nextPid, name, gender: gender === 'f' ? 'f' : 'm', bot: false, online: false, awayAt: O.now(), mic: false, talking: false, lastSay: 0, sid: 0 };
  }
  /* أول واحد هو صاحب الغرفة، والباقي يدخلوا من غير كرسي. لو اللعبة شغالة يدخلوا مشاهدين */
  function add(room, p) {
    if (!room.host) { room.host = p; room.seats[0] = p; return true; }
    const playing = room.phase !== 'lobby';
    const seatedOrWaiting = room.seats.filter(Boolean).length + room.waiting.length;
    if (!playing && seatedOrWaiting < room.size) { room.waiting.push(p); return true; }
    if (room.specs.length < MAX_SPECS) { room.specs.push(p); return true; }
    return false;
  }
  function detach(room, p) {
    for (const list of [room.waiting, room.specs]) { const i = list.indexOf(p); if (i >= 0) list.splice(i, 1); }
    const s = room.seats.indexOf(p);
    if (s >= 0) room.seats[s] = room.phase === 'lobby' ? null : bot(freeBot(room));
  }
  function freeBot(room) {
    const used = room.seats.filter(q => q && q.bot).map(q => q.look);
    for (let i = 0; i < BOTS.length; i++) if (!used.includes(i)) return i;
    return 0;
  }
  function fixHost(room) {
    const all = people(room);
    if (!all.includes(room.host)) room.host = all.find(q => q.online) || all[0] || null;
  }
  function say(room, seat, text, kind, name) {
    room.events.push({ n: ++room.eventN, seat, text, kind, name: name || '' });
    if (room.events.length > 14) room.events.shift();
  }

  /* ---------- بداية الماتش والدور وسحب الورق ---------- */
  function startMatch(room) { setupMatch(room); startRound(room); }
  function setupMatch(room) {
    room.waiting.splice(0).forEach(p => { if (room.specs.length < MAX_SPECS) room.specs.push(p); });
    for (let i = 0; i < room.size; i++) if (!room.seats[i]) room.seats[i] = bot(freeBot(room));
    Object.assign(room, { scores: new Array(teamCount(room)).fill(0), round: 0, starter: null, match: room.match + 1, rot: null, teams: null,
      pile: null, takenBy: null, hands: null, log: [], result: null, turn: -1 });
  }
  /* بداية جيم جديد: الفرق بالكراسي (اللي قدامك شريكك). تصويت الفرق مقفول إلا لو teamVote اتفتح */
  function newMatch(room) {
    if (room.size !== 4 || !O.teamVote) return startMatch(room);
    setupMatch(room);
    room.phase = 'teams';
    room.teams = { stage: 'vote', votes: {}, picks: {}, draws: {}, pile: null, until: 0, botAt: 0, order: null };
  }
  const voters = room => room.seats.map((p, s) => ({ p, s })).filter(x => !x.p.bot && x.p.online).map(x => x.s);
  function teamDraw(room) {
    Object.assign(room.teams, { stage: 'draw', pile: shuffle(TILES.map((_, i) => i)), draws: {}, botAt: O.now() + O.pickDelay * 2 });
  }
  function seatTeams(room, order) {
    room.seats = order.map(s => room.seats[s]);
    startRound(room);
  }
  function checkTeams(room) {
    const t = room.teams, v = voters(room);
    if (t.stage === 'vote') {
      if (!v.every(s => t.votes[s])) return false;
      const choose = v.filter(s => t.votes[s] === 'choose').length;
      if (choose > v.length - choose) { t.stage = 'pick'; t.picks = {}; } else teamDraw(room); // التعادل: الورق يحكم
      return true;
    }
    if (t.stage === 'pick') {
      if (!v.length) { teamDraw(room); return true; }
      if (!v.every(s => t.picks[s] !== undefined)) return false;
      // الاختيار يمشي لو الاتنين اختاروا بعض، أو اللي اخترته بوت
      const found = new Map();
      v.forEach(a => {
        const b = t.picks[a];
        if (!v.includes(b) || t.picks[b] === a) {
          const pair = [a, b].sort(), other = [0, 1, 2, 3].filter(s => !pair.includes(s));
          const teamA = pair.includes(0) ? pair : other, teamB = pair.includes(0) ? other : pair;
          found.set(teamA.join(''), [teamA[0], teamB[0], teamA[1], teamB[1]]);
        }
      });
      if (found.size !== 1) return false;
      seatTeams(room, [...found.values()][0]);
      return true;
    }
    return false;
  }
  function teamPickTile(room, s, slot) {
    const t = room.teams;
    if (t.stage !== 'draw' || t.draws[s] !== undefined || !Number.isInteger(slot) || slot < 0 || slot > 27 || Object.values(t.draws).includes(slot)) return false;
    t.draws[s] = slot;
    if (Object.keys(t.draws).length === 4) {
      const rank = [0, 1, 2, 3].sort((a, b) => value(t.pile[t.draws[b]]) - value(t.pile[t.draws[a]]));
      t.order = [rank[0], rank[2], rank[1], rank[3]]; // أكبر ورقتين مع بعض
      t.stage = 'reveal'; t.until = O.now() + O.revealDelay + 1500;
    }
    return true;
  }
  function startRound(room) {
    room.round++;
    const ids = TILES.map((_, i) => i).filter(i => !(room.size === 3 && i === 0)); // مود ٣: من غير البلاطة
    room.pile = shuffle(ids);
    room.takenBy = room.pile.map(() => -1);
    room.hands = room.seats.map(() => []);
    const now = O.now();
    Object.assign(room, { phase: 'picking', log: [], ends: null, passes: 0, result: null, opener: null, bone: null, turn: -1, rot: null, teams: null, botPickAt: room.seats.map(() => now + rand(500)) });
  }
  function take(room, s, slot) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= room.pile.length || room.pile[slot] === null) return false;
    room.hands[s].push(room.pile[slot]); room.pile[slot] = null; room.takenBy[slot] = s;
    return true;
  }
  function pick(room, s, slot) {
    if (room.phase !== 'picking' || room.hands[s].length >= need(room) || !take(room, s, slot)) return false;
    if (room.hands.every(h => h.length === need(room))) deal(room);
    return true;
  }
  function randomSlot(pile) {
    const free = []; pile.forEach((v, i) => { if (v !== null) free.push(i); });
    return free.length ? free[rand(free.length)] : -1;
  }
  /* خمس دُشش أو أكتر في ورق البداية: الدور يتقلب، واللي بعده يبدأه صاحب أكبر دَش */
  /* الدور يتقلب لو حد اتوزع له ٥ دُشش، أو ٦ ورقات أو أكتر فيهم نفس الرقم */
  function badHand(h) {
    const doubles = h.filter(id => TILES[id][0] === TILES[id][1]);
    if (doubles.length >= O.redealDoubles) return { num: null, list: doubles.sort((a, b) => TILES[a][0] - TILES[b][0]) };
    for (let n = 0; n <= 6; n++) {
      const same = h.filter(id => TILES[id].includes(n));
      if (same.length >= O.redealSuit) return { num: n, list: same };
    }
    return null;
  }
  function redeal(room) {
    const seat = room.hands.findIndex(h => badHand(h));
    if (seat < 0) return false;
    const { num, list } = badHand(room.hands[seat]);
    room.starter = null; room.opener = null; room.bone = null; room.turn = -1;
    room.result = { why: 'redeal', seat, num, doubles: list, winTeam: -1, points: 0, over: false };
    room.phase = 'roundEnd'; room.endAt = O.now();
    say(room, seat, 'معايا ' + (num === null ? list.length + ' دُشش' : list.length + ' ورقات فيهم ' + num) + '، الدور يتقلب!', 'info');
    return true;
  }
  function deal(room) {
    if (redeal(room)) return;
    room.phase = 'playing';
    let turn = room.starter;
    if (turn === null) {
      let best = -1;
      room.hands.forEach((h, s) => h.forEach(id => {
        const [a, b] = TILES[id], v = a === b ? 1000 + a : (a + b) * 10 + b; // أي دَش أكبر من أي ورقة عادية
        if (v > best) { best = v; turn = s; room.opener = id; }
      }));
    }
    // الكومة صف واحد بترتيب ثابت، والسحب من طرف واحد بس
    room.bone = room.size === 2 ? { order: room.pile.map((v, i) => v === null ? -1 : i).filter(i => i >= 0), end: null } : null;
    room.turn = turn; beginTurn(room);
  }
  const boneyard = room => room.size === 2 && room.pile ? room.pile.filter(v => v !== null).length : 0;

  /* الورق المسموح سحبه: أول سحبة من أي طرف من طرفي الصف، وبعدها نفس الطرف لحد آخر الدور */
  function drawable(room) {
    if (!room.bone) return [];
    const left = room.bone.order.filter(i => room.pile[i] !== null);
    if (!left.length) return [];
    const first = left[0], lastOne = left[left.length - 1];
    if (room.bone.end === 'a') return [first];
    if (room.bone.end === 'b') return [lastOne];
    return first === lastOne ? [first] : [first, lastOne];
  }
  /* ---------- اللعب ---------- */
  function legal(room, id) {
    if (!room.ends) return { L: true, R: false }; // أول نزلة: أي ورقة
    const [a, b] = TILES[id];
    return { L: a === room.ends[0] || b === room.ends[0], R: a === room.ends[1] || b === room.ends[1] };
  }
  const hasMove = (room, s) => room.hands[s].some(id => { const l = legal(room, id); return l.L || l.R; });
  function beginTurn(room) { room.stepAt = O.now(); }
  function play(room, s, id, side) {
    if (room.phase !== 'playing' || room.turn !== s || !room.hands[s].includes(id)) return false;
    if (!room.ends) side = 'L';
    if ((side !== 'L' && side !== 'R') || !legal(room, id)[side]) return false;
    const [a, b] = TILES[id];
    if (!room.ends) room.ends = [a, b];
    else { const i = side === 'L' ? 0 : 1; room.ends[i] = a === room.ends[i] ? b : a; }
    room.hands[s].splice(room.hands[s].indexOf(id), 1);
    room.log.push({ seat: s, id, side });
    room.opener = null; room.passes = 0;
    if (!room.hands[s].length) finish(room, s, 'out');
    else if (closed(room)) finish(room, -1, 'blocked'); // قفلت: نعدّ على طول من غير سحب ولا باس
    else { room.turn = (s + 1) % room.size; beginTurn(room); }
    return true;
  }
  /* القفلة: مفيش ولا ورقة لسه ما اتلعبتش (في الإيد أو في الكومة) تنفع على أي طرف */
  function closed(room) {
    const played = new Set(room.log.map(m => m.id));
    return TILES.every((t, id) => played.has(id) || (room.size === 3 && id === 0) || !room.ends.some(n => t.includes(n)));
  }
  function draw(room, s, slot) {
    if (room.phase !== 'playing' || room.turn !== s || !boneyard(room) || hasMove(room, s)) return false;
    const allowed = drawable(room);
    if (!allowed.includes(slot)) return false;
    const end = room.bone.end || (slot === allowed[0] ? 'a' : 'b');
    if (!take(room, s, slot)) return false;
    room.bone.end = end;
    beginTurn(room); say(room, s, 'سحبت', 'draw');
    return true;
  }
  function pass(room, s) {
    room.passes++; say(room, s, 'باس', 'pass');
    if (room.passes >= room.size && !boneyard(room)) return finish(room, -1, 'blocked');
    room.turn = (s + 1) % room.size; beginTurn(room);
  }
  function finish(room, seat, why) {
    const totals = new Array(teamCount(room)).fill(0);
    room.hands.forEach((h, s) => { totals[team(room, s)] += h.reduce((n, id) => n + TILES[id][0] + TILES[id][1], 0); });
    let win = -1;
    if (why === 'out') win = team(room, seat);
    else { const low = Math.min(...totals); if (totals.filter(v => v === low).length === 1) win = totals.indexOf(low); }
    const points = win < 0 ? 0 : totals.reduce((n, v, i) => i === win ? n : n + v, 0);
    if (win >= 0) room.scores[win] += points;
    room.starter = why === 'out' ? seat : win >= 0 ? win : 0;
    const over = room.scores.some(v => v >= room.target);
    room.result = { why, winTeam: win, points, over };
    room.phase = over ? 'gameEnd' : 'roundEnd';
    room.endAt = O.now();
    if (over) setupRotation(room);
  }
  function autoMove(room, s) {
    const options = [], count = new Array(7).fill(0);
    room.hands[s].forEach(id => TILES[id].forEach(v => count[v]++));
    room.hands[s].forEach(id => {
      const l = legal(room, id);
      ['L', 'R'].forEach(side => {
        if (!l[side]) return;
        const [a, b] = TILES[id], end = room.ends ? room.ends[side === 'L' ? 0 : 1] : a;
        options.push({ id, side, score: a + b + (a === b ? 4 : 0) + count[a === end ? b : a] * 1.2 + rand(100) / 100 });
      });
    });
    if (options.length) { options.sort((x, y) => y.score - x.score); play(room, s, options[0].id, options[0].side); }
    else if (boneyard(room)) { const ends = drawable(room); draw(room, s, ends[rand(ends.length)]); }
    else pass(room, s);
  }

  /* ---------- المشاهدين: مين ينزل مكان مين ---------- */
  function setupRotation(room) {
    const challenger = room.specs.find(p => p.online);
    if (!challenger) { room.rot = null; return; }
    const best = Math.max(...room.scores), winTeam = room.scores.indexOf(best), now = O.now();
    if (room.size === 4) {
      const losers = [0, 1, 2, 3].filter(s => s % 2 !== winTeam);
      const mate = room.specs.find(p => p.online && p !== challenger) || null;
      room.rot = { challenger, mate, votes: {}, losers, stage: mate ? 'pair' : 'choose', until: 0, picks: {}, pile: null, outSeat: -1, partner: -1 };
    } else {
      let losers = room.seats.map((_, i) => i).filter(i => i !== winTeam);
      const low = Math.min(...losers.map(i => room.scores[i]));
      losers = losers.filter(i => room.scores[i] === low);
      room.rot = { challenger, losers, stage: 'ready', until: now + O.nextDelay, picks: {}, pile: null, outSeat: losers[rand(losers.length)], partner: -1 };
    }
  }
  function swapIn(room) {
    const r = room.rot, out = room.seats[r.outSeat], c = r.challenger;
    room.specs.splice(room.specs.indexOf(c), 1);
    room.seats[r.outSeat] = c;
    if (out && !out.bot) room.specs.push(out); // اللي قام بيروح آخر طابور المشاهدين
    say(room, -1, c.name + ' نزل يلعب 💪', 'info');
    startMatch(room);
  }
  /* الاتنين المشاهدين وافقوا: ينزلوا مكان الفريق الخسران كله */
  function swapPair(room) {
    const r = room.rot, duo = [r.challenger, r.mate], outs = r.losers.map(s => room.seats[s]);
    duo.forEach(p => room.specs.splice(room.specs.indexOf(p), 1));
    r.losers.forEach((s, i) => { room.seats[s] = duo[i]; });
    outs.forEach(q => { if (q && !q.bot) room.specs.push(q); });
    say(room, -1, duo[0].name + ' و' + duo[1].name + ' نزلوا مع بعض 💪', 'info');
    startMatch(room);
  }
  function startLottery(room) {
    Object.assign(room.rot, { stage: 'lottery', pile: shuffle(TILES.map((_, i) => i)), picks: {}, until: 0, botAt: O.now() + O.pickDelay * 2 });
  }
  function lotPick(room, s, slot) {
    const r = room.rot;
    if (!r || r.stage !== 'lottery' || !r.losers.includes(s) || r.picks[s] !== undefined) return false;
    if (!Number.isInteger(slot) || slot < 0 || slot > 27 || Object.values(r.picks).includes(slot)) return false;
    r.picks[s] = slot;
    if (r.losers.every(q => r.picks[q] !== undefined)) {
      // الأكبر مجموع، ولو اتساووا فاللي فيها الرقم الأكبر
      const [x, y] = r.losers;
      r.partner = value(r.pile[r.picks[x]]) > value(r.pile[r.picks[y]]) ? x : y;
      r.outSeat = r.partner === x ? y : x;
      r.stage = 'reveal'; r.until = O.now() + O.revealDelay;
    }
    return true;
  }

  /* ---------- أوامر اللاعبين ---------- */
  function action(room, p, d) {
    const s = room.seats.indexOf(p);
    switch (d.type) {
      case 'sit':
        if (room.phase !== 'lobby' || !Number.isInteger(d.seat) || d.seat < 0 || d.seat >= room.size || room.seats[d.seat]) return false;
        detach(room, p); room.seats[d.seat] = p; return true;
      case 'watch':
        if (room.phase !== 'lobby' || room.specs.includes(p) || room.specs.length >= MAX_SPECS) return false;
        detach(room, p); room.specs.push(p); return true;
      case 'take': // مشاهد ينزل يلعب مكان بوت وسط الجيم، بنفس ورقه ونقطه
        if (!['picking', 'playing', 'roundEnd'].includes(room.phase) || s >= 0 || !Number.isInteger(d.seat) || !room.seats[d.seat] || !room.seats[d.seat].bot) return false;
        say(room, -1, p.name + ' قعد مكان ' + room.seats[d.seat].name, 'info');
        detach(room, p); room.seats[d.seat] = p; return true;
      case 'gender':
        if (room.phase !== 'lobby' || (d.gender !== 'm' && d.gender !== 'f')) return false;
        p.gender = d.gender; return true;
      case 'start':
        if (p !== room.host || room.phase !== 'lobby' || room.waiting.some(w => w.online)) return false;
        newMatch(room); return true;
      case 'tvote':
        if (room.phase !== 'teams' || s < 0 || room.teams.stage !== 'vote' || (d.v !== 'draw' && d.v !== 'choose')) return false;
        room.teams.votes[s] = d.v; checkTeams(room); return true;
      case 'tpick':
        if (room.phase !== 'teams' || s < 0 || room.teams.stage !== 'pick' || !Number.isInteger(d.seat) || d.seat < 0 || d.seat > 3 || d.seat === s) return false;
        room.teams.picks[s] = d.seat; checkTeams(room); return true;
      case 'tback':
        if (room.phase !== 'teams' || s < 0 || room.teams.stage !== 'pick') return false;
        Object.assign(room.teams, { stage: 'vote', votes: {}, picks: {} }); return true;
      case 'tdraw': return room.phase === 'teams' && s >= 0 && teamPickTile(room, s, d.slot);
      case 'pick': return s >= 0 && pick(room, s, d.slot);
      case 'play': return s >= 0 && play(room, s, d.id, d.side);
      case 'draw': return s >= 0 && draw(room, s, d.slot);
      case 'next':
        if (s < 0 || room.phase !== 'roundEnd' || d.round !== room.round) return false;
        startRound(room); return true;
      case 'rematch':
        if (room.phase !== 'gameEnd') return false;
        if (room.rot) { if (room.rot.stage !== 'ready' || (s < 0 && p !== room.rot.challenger)) return false; swapIn(room); return true; }
        if (s < 0) return false;
        newMatch(room); return true;
      case 'pair': {
        const r = room.rot;
        if (!r || r.stage !== 'pair' || (p !== r.challenger && p !== r.mate) || typeof d.v !== 'boolean') return false;
        if (!d.v) { // واحد رفض: أول واحد في الطابور ينزل مع واحد من الخسرانين، والتاني يستنى دوره
          say(room, -1, 'مش هينزلوا مع بعض، ' + r.challenger.name + ' هينزل مع واحد من الخسرانين', 'info');
          r.mate = null; r.votes = {}; r.stage = 'choose'; return true;
        }
        r.votes[p.pid] = true;
        if (r.votes[r.challenger.pid] && r.votes[r.mate.pid]) swapPair(room);
        return true;
      }
      case 'choose': {
        const r = room.rot;
        if (!r || r.stage !== 'choose' || p !== r.challenger) return false;
        if (d.seat === -1) { startLottery(room); return true; }
        if (!r.losers.includes(d.seat)) return false;
        r.partner = d.seat; r.outSeat = r.losers.find(q => q !== d.seat);
        swapIn(room); return true;
      }
      case 'lot': return s >= 0 && lotPick(room, s, d.slot);
      case 'voice': p.mic = !!d.mic; p.talking = !!d.mic && !!d.talking; return true;
      case 'leave':
        detach(room, p); fixHost(room);
        if (room.rot && (room.rot.challenger === p || room.rot.mate === p)) { room.rot = null; setupRotation(room); }
        return true;
    }
    return false;
  }

  /* ---------- نبضة اللعبة: البوتات واللي فصل واللي اتأخر ---------- */
  function tick(room) {
    const now = O.now();
    if (room.phase === 'lobby') return false;
    if (room.phase === 'teams') {
      const t = room.teams;
      if (t.stage === 'reveal') { if (now > t.until) { seatTeams(room, t.order); return true; } return false; }
      if (t.stage === 'draw') {
        const q = [0, 1, 2, 3].find(s => t.draws[s] === undefined && isAuto(room.seats[s], now));
        if (q === undefined || now < t.botAt) return false;
        let slot; do slot = rand(28); while (Object.values(t.draws).includes(slot));
        teamPickTile(room, q, slot); t.botAt = now + O.pickDelay; return true;
      }
      // لو حد فصل وهو لسه ما صوّتش، ما نفضلش مستنيينه
      return room.seats.some(p => !p.bot && p.online) && checkTeams(room);
    }
    if (room.phase === 'picking') {
      let changed = false;
      room.seats.forEach((p, s) => {
        if (room.phase !== 'picking' || room.hands[s].length >= need(room)) return;
        const auto = isAuto(p, now);
        if (auto && now >= room.botPickAt[s]) {
          pick(room, s, randomSlot(room.pile));
          room.botPickAt[s] = now + O.pickDelay + rand(O.pickDelay); changed = true;
        }
      });
      return changed;
    }
    if (room.phase === 'playing') {
      const s = room.turn, p = room.seats[s];
      const auto = isAuto(p, now);
      const mustPass = !hasMove(room, s) && !boneyard(room);
      if ((mustPass || auto) && now - room.stepAt > O.botDelay) {
        if (mustPass) pass(room, s); else autoMove(room, s);
        return true;
      }
      return false;
    }
    if (room.phase === 'roundEnd') { if (now - room.endAt > O.nextDelay) { startRound(room); return true; } return false; }
    // gameEnd
    const r = room.rot;
    if (!r) { if (room.specs.some(q => q.online)) { setupRotation(room); return true; } return false; }
    if ([r.challenger, r.mate].some(q => q && !q.online && now - q.awayAt > O.awayLimit)) { room.rot = null; setupRotation(room); return true; }
    if (r.stage === 'ready' && now > r.until) { swapIn(room); return true; }
    if (r.stage === 'reveal' && now > r.until) { swapIn(room); return true; }
    if (r.stage === 'lottery') {
      const q = r.losers.find(s => r.picks[s] === undefined && isAuto(room.seats[s], now));
      if (q !== undefined && now >= r.botAt) {
        let slot; do slot = rand(28); while (Object.values(r.picks).includes(slot));
        lotPick(room, q, slot); r.botAt = now + O.pickDelay * 2; return true;
      }
    }
    return false;
  }

  /* كل لاعب بيوصله ورقه هو بس */
  function view(room, p) {
    const me = room.seats.indexOf(p), r = room.rot;
    const info = q => q && { pid: q.pid || 0, name: q.name, gender: q.gender, bot: !!q.bot, online: here(q), mic: !!q.mic, talking: !!q.talking, sid: q.sid || 0, look: q.bot ? q.look : -1 };
    return {
      code: room.code, size: room.size, phase: room.phase, you: me, pid: p.pid, role: me >= 0 ? 'seat' : room.specs.includes(p) ? 'spec' : 'waiting',
      isHost: p === room.host, hostName: room.host ? room.host.name : '', target: room.target, match: room.match, round: room.round,
      players: room.seats.map(info), specs: room.specs.map(info), waiting: room.waiting.map(info),
      scores: room.scores, turn: room.turn, log: room.log, opener: room.turn === me && me >= 0 ? room.opener : null, bone: room.bone && room.phase === 'playing' ? room.bone : null,
      hand: me >= 0 && room.hands ? room.hands[me] : [], counts: room.hands ? room.hands.map(h => h.length) : [], need: need(room),
      pile: room.pile ? room.pile.map(v => v === null ? 0 : 1) : [], takenBy: room.takenBy || [], boneyard: boneyard(room),
      result: room.result, events: room.events,
      // الإيدين بتتكشف للكل بعد ما الدور يخلص بس
      reveal: (room.phase === 'roundEnd' || room.phase === 'gameEnd') && room.hands ? room.hands.map(h => h.slice()) : null,
      teams: room.phase === 'teams' ? { stage: room.teams.stage, votes: room.teams.votes, picks: room.teams.picks, draws: room.teams.draws,
        tiles: room.teams.stage === 'reveal' ? Object.fromEntries(Object.entries(room.teams.draws).map(([q, slot]) => [q, room.teams.pile[slot]])) : {}, order: room.teams.stage === 'reveal' ? room.teams.order : null } : null,
      rot: r && { stage: r.stage, losers: r.losers, challenger: r.challenger.pid, challengerName: r.challenger.name, mate: r.mate ? r.mate.pid : 0, mateName: r.mate ? r.mate.name : '', votes: r.votes || {},
        outSeat: r.stage === 'pair' || r.stage === 'choose' || r.stage === 'lottery' ? -1 : r.outSeat, partner: r.partner,
        picks: r.picks, tiles: r.stage === 'reveal' ? Object.fromEntries(r.losers.map(q => [q, r.pile[r.picks[q]]])) : {} }
    };
  }
  return { newRoom, newPlayer, add, action, tick, view, people, fixHost, detach, say, legal, hasMove, TILES };
}
if (typeof module !== 'undefined' && module.exports) module.exports = { createDomino };
else root.DominoCore = { createDomino };
})(globalThis);
