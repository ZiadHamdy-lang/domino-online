import './public/core.js';

const { createDomino } = globalThis.DominoCore;
const PHRASES = ['صباح الفل 😎', 'يلا بسرعة ⏳', 'الله ينور 👏', 'إيه ده! 😂', 'هتخسروا 🔥', 'معلش 🙃'];
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const cleanName = v => String(v || '').replace(/[<>&"'\u0000-\u001f‪-‮⁦-⁩]/g, '').trim().slice(0, 12) || 'لاعب';
const deviceId = d => (typeof d.dev === 'string' && /^[a-z0-9]{12,40}$/.test(d.dev) ? d.dev : '');
const randomInt = n => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
const randomHex = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(x => x.toString(16).padStart(2, '0')).join(''); };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/config' && request.method === 'GET') {
        let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
        if (env.ICE_SERVERS) { try { iceServers = JSON.parse(env.ICE_SERVERS); } catch {} }
        return json({ iceServers });
      }
      if (url.pathname === '/api/create' && request.method === 'POST') {
        let data; try { data = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
        const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        const code = Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join('');
        const id = env.ROOMS.idFromName(code);
        return env.ROOMS.get(id).fetch('https://room.internal/create', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...(data || {}), code }) });
      }
      const code = String(url.searchParams.get('code') || (request.method === 'POST' ? await request.clone().json().catch(() => ({})).then(x => x.code) : '') || '').toUpperCase().trim();
      if (!/^[A-Z0-9]{5}$/.test(code)) return json({ error: 'كود الغرفة غير صحيح' }, 400);
      const id = env.ROOMS.idFromName(code);
      return env.ROOMS.get(id).fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};

export class DominoRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.room = null;
    this.game = createDomino({ target: 101, botDelay: 1400, pickDelay: 800, awayLimit: 30000, rand: randomInt });
  }

  allSockets() { return this.state.getWebSockets(); }
  socketToken(ws) { try { return ws.deserializeAttachment()?.token || null; } catch { return null; } }
  findPlayer(token) { return this.room && this.game.people(this.room).find(p => p.token === token); }

  async load() {
    if (this.room) return this.room;
    const saved = await this.state.storage.get('room');
    if (!saved) return null;
    const room = JSON.parse(saved);
    const hostPid = room.hostPid;
    const rotChallengerPid = room.rotChallengerPid;
    const rotMatePid = room.rotMatePid;
    delete room.hostPid; delete room.rotChallengerPid; delete room.rotMatePid;
    room.host = null;
    const all = [...room.seats.filter(Boolean), ...room.waiting, ...room.specs];
    room.host = all.find(p => p.pid === hostPid) || null;
    if (room.rot) {
      room.rot.challenger = all.find(p => p.pid === rotChallengerPid) || null;
      if ('mate' in room.rot) room.rot.mate = all.find(p => p.pid === rotMatePid) || null;
    }
    const connected = new Set(this.allSockets().map(ws => this.socketToken(ws)).filter(Boolean));
    for (const p of all) {
      const active = connected.has(p.token);
      if (p.online && !active) p.awayAt = Date.now();
      p.online = active;
      p.mic = active ? !!p.mic : false;
      p.talking = active ? !!p.talking : false;
    }
    this.room = room;
    return room;
  }

  async save() {
    if (!this.room) return;
    const hostPid = this.room.host?.pid ?? null;
    const rotChallengerPid = this.room.rot?.challenger?.pid ?? null;
    const rotMatePid = this.room.rot?.mate?.pid ?? null;
    const snapshot = { ...this.room, host: null, hostPid, rotChallengerPid, rotMatePid, rot: this.room.rot ? { ...this.room.rot, challenger: null, mate: null } : null };
    await this.state.storage.put('room', JSON.stringify(snapshot));
  }

  send(ws, event, data) {
    try { ws.send(JSON.stringify({ event, data })); } catch {}
  }
  sendPlayer(player, event, data) {
    for (const ws of this.allSockets()) if (this.socketToken(ws) === player.token) this.send(ws, event, data);
  }
  broadcast() {
    if (!this.room) return;
    for (const ws of this.allSockets()) {
      const p = this.findPlayer(this.socketToken(ws));
      if (p) this.send(ws, 'message', this.game.view(this.room, p));
    }
  }
  async ensureAlarm(delay = 1000) {
    try { await this.state.storage.setAlarm(Date.now() + delay); } catch {}
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/create' && request.method === 'POST') {
      if (await this.load()) return json({ error: 'تعذر إنشاء الغرفة، حاول مرة أخرى' }, 409);
      const d = await request.json().catch(() => ({}));
      const code = String(d.code || '').toUpperCase();
      if (!/^[A-Z0-9]{5}$/.test(code)) return json({ error: 'كود الغرفة غير صحيح' }, 400);
      const room = this.game.newRoom(code, d.size);
      room.seenAt = Date.now();
      const p = this.makePlayer(room, d);
      this.game.add(room, p);
      this.room = room;
      await this.save();
      return json({ code: room.code, token: p.token });
    }
    const room = await this.load();
    if (url.pathname === '/api/events' && request.method === 'GET') {
      const token = url.searchParams.get('token');
      const p = room && this.findPlayer(token);
      if (!p) return new Response('gone', { status: 404 });
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('ok', { status: 200 });
      const pair = new WebSocketPair();
      const client = pair[0], server = pair[1];
      for (const old of this.allSockets()) if (this.socketToken(old) === token) { try { old.close(4001, 'reconnected'); } catch {} }
      server.serializeAttachment({ token });
      this.state.acceptWebSocket(server);
      p.online = true; p.sid = (p.sid || 0) + 1; p.mic = false; p.talking = false;
      room.seenAt = Date.now();
      await this.save();
      this.broadcast();
      if (room.phase !== 'lobby') await this.ensureAlarm();
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === '/api/join' && request.method === 'POST') {
      if (!room) return json({ error: 'الغرفة دي مش موجودة' }, 404);
      const d = await request.json().catch(() => ({}));
      const dev = deviceId(d), name = cleanName(d.name);
      const people = this.game.people(room);
      const back = (dev && people.find(q => q.dev === dev)) || people.find(q => !q.online && q.sid > 0 && q.name === name) || null;
      if (back) {
        for (const old of this.allSockets()) if (this.socketToken(old) === back.token) { try { old.close(4001, 'reconnected'); } catch {} }
        back.token = randomHex(18); back.name = name; back.awayAt = Date.now(); back.dev = dev || back.dev || '';
        room.seenAt = Date.now(); await this.save(); this.broadcast();
        return json({ code: room.code, token: back.token });
      }
      const p = this.makePlayer(room, d);
      const names = people.map(q => q.name);
      for (let n = 2; names.includes(p.name); n++) p.name = name.slice(0, 10) + ' ' + n;
      if (!this.game.add(room, p)) return json({ error: 'الغرفة كاملة (حتى كراسي المشاهدين)' }, 409);
      room.seenAt = Date.now(); await this.save(); this.broadcast();
      return json({ code: room.code, token: p.token });
    }
    if (url.pathname === '/api/action' && request.method === 'POST') {
      if (!room) return json({ error: 'الغرفة اتقفلت' }, 404);
      const d = await request.json().catch(() => ({}));
      const p = this.findPlayer(d.token);
      if (!p) return json({ error: 'الغرفة اتقفلت' }, 404);
      if (d.type === 'rtc') {
        const now = Date.now();
        if (now - p.rtcAt > 10000) { p.rtcAt = now; p.rtcCount = 0; }
        const to = this.game.people(room).find(q => q.pid === d.to && q !== p);
        if (!to || ++p.rtcCount > 300 || !d.data || typeof d.data !== 'object') return json({ ok: false });
        this.sendPlayer(to, 'rtc', { from: p.pid, fromSid: p.sid, toSid: d.toSid, data: d.data });
        await this.save(); return json({ ok: true });
      }
      if (d.type === 'say') {
        const ok = Number.isInteger(d.i) && !!PHRASES[d.i] && Date.now() - p.lastSay > 2000;
        if (ok) { p.lastSay = Date.now(); this.game.say(room, room.seats.indexOf(p), PHRASES[d.i], 'chat', p.name); this.broadcast(); }
        await this.save(); return json({ ok });
      }
      const ok = this.game.action(room, p, d);
      if (ok && d.type === 'leave') {
        p.online = false; p.awayAt = Date.now();
        for (const ws of this.allSockets()) if (this.socketToken(ws) === p.token) { try { ws.close(1000, 'left'); } catch {} }
        if (!this.game.people(room).length) { await this.state.storage.delete('room'); this.room = null; return json({ ok: true }); }
      }
      if (ok) { room.seenAt = Date.now(); this.broadcast(); }
      await this.save();
      if (room.phase !== 'lobby') await this.ensureAlarm();
      else { try { await this.state.storage.deleteAlarm(); } catch {} }
      return json({ ok });
    }
    return json({ error: 'not found' }, 404);
  }

  makePlayer(room, d) {
    const p = this.game.newPlayer(room, cleanName(d.name), d.gender);
    Object.assign(p, { token: randomHex(18), rtcCount: 0, rtcAt: 0, dev: deviceId(d) });
    return p;
  }

  async alarm() {
    const room = await this.load();
    if (!room) return;
    const now = Date.now();
    const all = this.game.people(room);
    if (!all.some(p => p.online)) {
      if (now - (room.seenAt || now) > 15 * 60000) { await this.state.storage.delete('room'); this.room = null; return; }
      await this.ensureAlarm(Math.max(1000, 15 * 60000 - (now - (room.seenAt || now))));
      return;
    }
    if (room.phase === 'lobby') { try { await this.state.storage.deleteAlarm(); } catch {} return; }
    room.seenAt = now;
    let changed = false;
    all.filter(p => !p.online && now - p.awayAt > 60000 && (room.phase === 'lobby' || !room.seats.includes(p))).forEach(p => {
      this.game.action(room, p, { type: 'leave' }); changed = true;
    });
    if (this.game.tick(room)) changed = true;
    if (changed) { await this.save(); this.broadcast(); }
    await this.ensureAlarm(1000);
  }

  async webSocketClose(ws) {
    const room = await this.load();
    const p = room && this.findPlayer(this.socketToken(ws));
    if (!p) return;
    p.online = false; p.mic = false; p.talking = false; p.awayAt = Date.now();
    await this.save(); this.broadcast();
    const anyOnline = this.game.people(room).some(q => q.online);
    if (!anyOnline) await this.ensureAlarm(15 * 60000);
    else if (room.phase !== 'lobby') await this.ensureAlarm(1000);
  }
  async webSocketError(ws) { await this.webSocketClose(ws); }
  async webSocketMessage() {}
}
