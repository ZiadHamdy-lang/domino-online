// دومينو الحارة - سيرفر الأونلاين (Node 18+، من غير أي مكتبات)
// القواعد كلها في public/core.js ، وهنا بس الاتصال والغرف وتوصيل المايك
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { createDomino } = require('./public/core.js');

const PORT = process.env.PORT || 3000;
const num = (v, d) => Number(v) || d;
const game = createDomino({
  target: num(process.env.TARGET, 101), botDelay: num(process.env.BOT_DELAY, 1400),
  pickDelay: num(process.env.PICK_DELAY, 800), awayLimit: num(process.env.AWAY_LIMIT, 30000), rand: n => crypto.randomInt(n)
});
// سيرفرات المايك. لو صوت حد مش بيوصل (بعض شبكات الموبايل) ضيف TURN هنا من متغير ICE_SERVERS
let ICE = [{ urls: 'stun:stun.l.google.com:19302' }];
if (process.env.ICE_SERVERS) { try { ICE = JSON.parse(process.env.ICE_SERVERS); } catch { console.error('ICE_SERVERS لازم يبقى JSON'); } }

const PAGES = { '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/core.js': ['core.js', 'text/javascript'] };
const PHRASES = ['صباح الفل 😎', 'يلا بسرعة ⏳', 'الله ينور 👏', 'إيه ده! 😂', 'هتخسروا 🔥', 'معلش 🙃'];
const rooms = new Map();
const cleanName = v => String(v || '').replace(/[<>&"'\u0000-\u001f‪-‮⁦-⁩]/g, '').trim().slice(0, 12) || 'لاعب';

function newCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c; do { c = Array.from({ length: 5 }, () => abc[crypto.randomInt(abc.length)]).join(''); } while (rooms.has(c));
  return c;
}
const deviceId = d => (typeof d.dev === 'string' && /^[a-z0-9]{12,40}$/.test(d.dev) ? d.dev : '');
// نفس الجهاز، أو حد بنفس الاسم النت فاصل عنده
function samePerson(room, d) {
  const all = game.people(room), dev = deviceId(d), name = cleanName(d.name);
  return (dev && all.find(q => q.dev === dev)) || all.find(q => !q.online && q.sid > 0 && q.name === name) || null;
}
function makePlayer(room, d) {
  const p = game.newPlayer(room, cleanName(d.name), d.gender);
  Object.assign(p, { token: crypto.randomBytes(18).toString('hex'), res: null, rtcCount: 0, rtcAt: 0, dev: deviceId(d) });
  return p;
}
const sse = (p, data, event) => { if (p.res) p.res.write((event ? 'event: ' + event + '\n' : '') + 'data: ' + JSON.stringify(data) + '\n\n'); };
function broadcast(room) { game.people(room).forEach(p => sse(p, game.view(room, p))); }
function close(p) { if (p.res) { const r = p.res; p.res = null; p.online = false; r.end(); } }

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const all = game.people(room);
    if (!all.some(p => p.online)) { if (now - room.seenAt > 15 * 60000) rooms.delete(code); continue; } // مفيش حد: اللعبة تقف
    room.seenAt = now;
    let changed = false;
    // حد قفل الصفحة: المنتظر والمشاهد يتشالوا، واللي على كرسي يتشال لو لسه في الانتظار
    all.filter(p => !p.online && now - p.awayAt > 60000 && (room.phase === 'lobby' || !room.seats.includes(p))).forEach(p => {
      game.action(room, p, { type: 'leave' }); changed = true;
    });
    if (game.tick(room)) changed = true;
    if (changed) broadcast(room);
  }
}, 200);
setInterval(() => rooms.forEach(r => game.people(r).forEach(p => p.res && p.res.write(': ping\n\n'))), 15000);

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
function find(code, token) {
  const room = rooms.get(String(code || '').toUpperCase());
  const p = room && typeof token === 'string' && game.people(room).find(q => q.token === token);
  return p ? { room, p } : null;
}
function api(url, d, res) {
  if (url === '/api/create') {
    if (rooms.size >= 500) return send(res, 503, { error: 'السيرفر مليان، جرب بعدين' });
    const room = game.newRoom(newCode(), d.size);
    room.seenAt = Date.now();
    const p = makePlayer(room, d); game.add(room, p); rooms.set(room.code, room);
    return send(res, 200, { code: room.code, token: p.token });
  }
  if (url === '/api/join') {
    const room = rooms.get(String(d.code || '').toUpperCase().trim());
    if (!room) return send(res, 404, { error: 'الغرفة دي مش موجودة' });
    const back = samePerson(room, d);
    if (back) { // نفس الشخص رجع: ياخد مكانه القديم بدل ما يبقى اتنين
      if (back.res) { sse(back, {}, 'moved'); close(back); }
      Object.assign(back, { token: crypto.randomBytes(18).toString('hex'), name: cleanName(d.name), awayAt: Date.now() });
      broadcast(room);
      return send(res, 200, { code: room.code, token: back.token });
    }
    const p = makePlayer(room, d);
    const names = game.people(room).map(q => q.name);
    for (let n = 2; names.includes(p.name); n++) p.name = cleanName(d.name).slice(0, 10) + ' ' + n;
    if (!game.add(room, p)) return send(res, 409, { error: 'الغرفة كاملة (حتى كراسي المشاهدين)' });
    broadcast(room);
    return send(res, 200, { code: room.code, token: p.token });
  }
  if (url === '/api/action') {
    const f = find(d.code, d.token);
    if (!f) return send(res, 404, { error: 'الغرفة اتقفلت' });
    const { room, p } = f;
    if (d.type === 'rtc') { // تمرير إشارات المايك بين لاعبين في نفس الغرفة
      const now = Date.now();
      if (now - p.rtcAt > 10000) { p.rtcAt = now; p.rtcCount = 0; }
      const to = game.people(room).find(q => q.pid === d.to && q !== p);
      if (!to || ++p.rtcCount > 300 || !d.data || typeof d.data !== 'object') return send(res, 200, { ok: false });
      sse(to, { from: p.pid, fromSid: p.sid, toSid: d.toSid, data: d.data }, 'rtc');
      return send(res, 200, { ok: true });
    }
    if (d.type === 'say') {
      const ok = Number.isInteger(d.i) && !!PHRASES[d.i] && Date.now() - p.lastSay > 2000;
      if (ok) { p.lastSay = Date.now(); game.say(room, room.seats.indexOf(p), PHRASES[d.i], 'chat', p.name); broadcast(room); }
      return send(res, 200, { ok });
    }
    const ok = game.action(room, p, d);
    if (ok && d.type === 'leave') { close(p); if (!game.people(room).length) rooms.delete(room.code); }
    if (ok) broadcast(room);
    return send(res, 200, { ok });
  }
  send(res, 404, { error: 'not found' });
}

http.createServer((req, res) => {
  let u; try { u = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end(); }
  if (req.method === 'GET' && Object.prototype.hasOwnProperty.call(PAGES, u.pathname)) {
    const [file, type] = PAGES[u.pathname];
    return fs.readFile(path.join(__dirname, 'public', file), (err, buf) => {
      if (err) { res.writeHead(500); return res.end(file + ' missing'); }
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(buf);
    });
  }
  if (req.method === 'GET' && u.pathname === '/api/config') return send(res, 200, { iceServers: ICE });
  if (req.method === 'GET' && u.pathname === '/api/events') {
    const f = find(u.searchParams.get('code'), u.searchParams.get('token'));
    if (!f) return send(res, 404, { error: 'gone' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const { room, p } = f;
    if (p.res) p.res.end();
    p.res = res; p.online = true; p.sid++; p.mic = false; p.talking = false;
    req.on('close', () => { if (p.res === res) { p.res = null; p.online = false; p.mic = false; p.talking = false; p.awayAt = Date.now(); broadcast(room); } });
    return broadcast(room);
  }
  if (req.method === 'POST' && u.pathname.startsWith('/api/')) {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 30000) req.destroy(); });
    return req.on('end', () => {
      let d; try { d = JSON.parse(body || '{}'); } catch { return send(res, 400, { error: 'bad json' }); }
      if (!d || typeof d !== 'object') return send(res, 400, { error: 'bad request' });
      try { api(u.pathname, d, res); } catch (e) { console.error(e); send(res, 500, { error: 'حصل خطأ في السيرفر' }); }
    });
  }
  res.writeHead(404); res.end('not found');
}).listen(PORT, () => console.log('دومينو شغال على http://localhost:' + PORT));
