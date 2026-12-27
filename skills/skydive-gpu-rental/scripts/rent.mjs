#!/usr/bin/env node
// Rent one RTX 5090 near this Mac on Vast.ai. Only `create` can start charges, and only with an approved plan.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile, writeFile, rename, mkdir, open, unlink} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const API = 'https://console.vast.ai';
const run = promisify(execFile);
const DEAD = ['exited', 'unknown', 'offline'];

/** Round trip in ms: ping first; hosts that ignore ping are reached with traceroute. null = not measured. */
export async function roundTrip(ip) {
  const out = async (cmd, args, ms) => { try { return (await run(cmd, args, {timeout: ms})).stdout; } catch (e) { return e.stdout || ''; } };
  const m = (await out('/sbin/ping', ['-c', '5', '-i', '0.2', '-t', '4', ip], 6000)).match(/= [\d.]+\/([\d.]+)\//);
  if (m) return Number(m[1]);
  const hop = (await out('/usr/sbin/traceroute', ['-n', '-q', '1', '-w', '1', '-m', '20', ip], 25000)).trim().split('\n').at(-1)?.match(/^\s*\d+\s+(\S+)\s+([\d.]+) ms/);
  return hop && hop[1] === ip ? Number(hop[2]) : null;
}

export function checkPlan(p) {
  const num = k => typeof p?.[k] === 'number' && Number.isFinite(p[k]) && p[k] > 0;
  for (const k of ['maxHourlyUsd', 'maxTotalUsd', 'maxHours', 'maxRoundTripMs', 'minRamGb', 'diskGb', 'downloadGb', 'minCudaMajor', 'minReliability'])
    if (!num(k)) throw Error(`plan.${k} must be a positive number`);
  if (!/^[a-z0-9-]{4,60}$/.test(p.label || '')) throw Error('plan.label: 4-60 of a-z 0-9 -');
  if (!Array.isArray(p.countries) || !p.countries.length) throw Error('plan.countries is empty');
  return p;
}

/** The most this rental can cost: compute and disk for all hours, plus the model download. */
export const ceiling = (o, p) => o.dph_total * p.maxHours + (o.inet_down_cost || 0) * p.downloadGb;

export function usable(o, p) {
  return o.gpu_name === 'RTX 5090' && o.num_gpus === 1 && o.rentable !== false && p.countries.includes((o.geolocation || '').slice(-2)) &&
    o.cpu_ram / 1024 >= p.minRamGb && o.disk_space >= p.diskGb && Math.floor(o.cuda_max_good) >= p.minCudaMajor &&
    o.reliability2 >= p.minReliability && o.dph_total <= p.maxHourlyUsd && ceiling(o, p) <= p.maxTotalUsd;
}

export const brief = (o, p, ms) => ({offerId: o.id, place: o.geolocation, roundTripMs: ms === null ? null : Math.round(ms),
  hourlyUsd: +o.dph_total.toFixed(3), mostItCanCostUsd: +ceiling(o, p).toFixed(2), ramGb: Math.round(o.cpu_ram / 1024), driver: o.driver_version,
  reliability: +o.reliability2.toFixed(3), downMbps: Math.round(o.inet_down || 0)});

export function client({fetch, key}) {
  return async (method, path, body) => {
    const headers = {'Content-Type': 'application/json'}; if (key) headers.Authorization = `Bearer ${key}`;
    const r = await fetch(API + path, {method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000)});
    if (!r.ok) throw Object.assign(Error(`HTTP ${r.status} on ${method} ${path.split('?')[0]}`), {status: r.status});
    return r.json();
  };
}

export async function offers(api, p) {
  const q = {gpu_name: {eq: 'RTX 5090'}, num_gpus: {eq: 1}, rentable: {eq: true}, type: 'on-demand', allocated_storage: p.diskGb, order: [['dph_total', 'asc']], limit: 400};
  return ((await api('GET', '/api/v0/bundles/?q=' + encodeURIComponent(JSON.stringify(q)))).offers || []);
}

export async function search(api, p, measure = roundTrip) {
  const good = (await offers(api, p)).filter(o => usable(o, p));
  const ms = new Map(await Promise.all([...new Set(good.map(o => o.public_ipaddr?.trim()))].filter(Boolean).map(async ip => [ip, await measure(ip)])));
  const all = good.map(o => brief(o, p, ms.get(o.public_ipaddr?.trim()) ?? null));
  const near = all.filter(o => o.roundTripMs !== null && o.roundTripMs <= p.maxRoundTripMs).sort((a, b) => a.roundTripMs - b.roundTripMs || a.hourlyUsd - b.hourlyUsd);
  return {near, tooFarOrNotMeasured: all.filter(o => !near.includes(o))};
}

/** Runs in the rented container: at the deadline it stops its own instance, even if this Mac is off. A restart does not extend the deadline. */
export const watchdog = hours => `env | grep -E '^(CONTAINER_ID|CONTAINER_API_KEY)=' > /root/.self; chmod 600 /root/.self
[ -s /root/deadline ] || echo $(( $(date +%s) + ${Math.floor(hours * 3600)} )) > /root/deadline
cat > /root/watchdog.sh <<'W'
. /root/.self
while [ "$(date +%s)" -lt "$(cat /root/deadline)" ]; do sleep 20; done
while true; do curl -s -m 20 -X PUT "${API}/api/v0/instances/$CONTAINER_ID/" -H "Authorization: Bearer $CONTAINER_API_KEY" -H 'Content-Type: application/json' -d '{"state":"stopped"}'; sleep 30; done
W
pkill -f /root/watchdog.sh; command -v curl >/dev/null || (apt-get update && apt-get install -y curl); nohup bash /root/watchdog.sh >/root/watchdog.log 2>&1 &`;

export function ledger(path) {
  const read = async () => { try { return JSON.parse(await readFile(path, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
  const save = async s => { await mkdir(dirname(path), {recursive: true}); await writeFile(path + '.tmp', JSON.stringify(s, null, 1), {mode: 0o600}); await rename(path + '.tmp', path); return s; };
  return {read, save};
}
const mine = (list, s) => list.filter(i => i.id === s.instanceId || i.label === s.label);
const instances = async api => { const r = await api('GET', '/api/v1/instances/'); if (!Array.isArray(r.instances)) throw Error('instance list unavailable'); if (r.next_token) throw Error('more than one page of instances: look at the account first'); return r.instances; };

export async function create(api, p, led, measure = roundTrip, now = () => Date.now()) {
  const old = await led.read();
  if (old && old.phase !== 'destroyed') return {phase: 'earlier_rental_open', ledger: old, note: 'run status first; a second machine is never started'};
  const a = p.approved;
  if (!a || a.byUser !== true || !Number.isInteger(a.offerId)) return {phase: 'not_approved'};
  const offer = (await offers(api, p)).find(o => o.id === a.offerId);
  if (!offer) return {phase: 'offer_gone'};
  if (!usable(offer, p)) return {phase: 'offer_no_longer_fits', offer: brief(offer, p, null)};
  const ms = await measure(offer.public_ipaddr.trim());
  if (ms === null || ms > p.maxRoundTripMs) return {phase: 'too_far', offer: brief(offer, p, ms)};
  const user = await api('GET', '/api/v0/users/current/'), have = Math.max(user.credit ?? 0, user.balance ?? 0);
  if (have < ceiling(offer, p)) return {phase: 'not_enough_credit', haveUsd: have, needUsd: +ceiling(offer, p).toFixed(2)};
  if ((await instances(api)).some(i => i.label === p.label)) return {phase: 'label_already_in_use'};
  // Written before the request: if the answer is lost, status finds the machine by its label instead of ordering again.
  let s = await led.save({phase: 'pending', label: p.label, offer: brief(offer, p, ms), stopBy: new Date(now() + p.maxHours * 3600e3).toISOString(), askedAt: new Date(now()).toISOString()});
  try {
    const r = await api('PUT', `/api/v0/asks/${offer.id}/`, {image: p.image, disk: p.diskGb, label: p.label, runtype: 'ssh_direct', target_state: 'running',
      cancel_unavail: true, env: '-e NVIDIA_DISABLE_REQUIRE=1 -p 9000:9000', onstart: watchdog(p.maxHours)});
    if (!r.new_contract) return await led.save({...s, phase: 'unclear', note: 'no instance id in the answer'});
    s = await led.save({...s, phase: 'created', instanceId: r.new_contract});
  } catch (e) { return led.save({...s, phase: 'unclear', note: e.message}); }
  return s;
}

export async function status(api, led) {
  const s = await led.read(); if (!s) return {phase: 'none'};
  const found = mine(await instances(api), s);
  if (found.length > 1) return {phase: 'more_than_one_machine', ids: found.map(i => i.id)};
  const i = found[0]; if (!i) return {...s, machine: 'not in the account list'};
  if (!s.instanceId) await led.save({...s, phase: 'created', instanceId: i.id});
  return {phase: 'created', instanceId: i.id, state: i.actual_status, willNotStart: DEAD.includes(i.actual_status), ssh: i.public_ipaddr && i.ports?.['22/tcp'] ? `ssh -p ${i.ports['22/tcp'][0].HostPort} root@${i.public_ipaddr.trim()}` : null,
    live: i.ports?.['9000/tcp'] ? `${i.public_ipaddr.trim()}:${i.ports['9000/tcp'][0].HostPort}` : null, stopBy: s.stopBy, overdue: Date.now() > Date.parse(s.stopBy) && i.actual_status === 'running'};
}

export async function stop(api, led) {
  const s = await led.read(); if (!s?.instanceId) return {phase: 'no_known_machine', note: 'run status first'};
  await api('PUT', `/api/v0/instances/${s.instanceId}/`, {state: 'stopped'});
  await led.save({...s, phase: 'stop_requested'}); return {phase: 'stop_requested', instanceId: s.instanceId, note: 'the disk still costs money until destroy'};
}
/** Permanent. The id must be typed again, and only the machine in the ledger can go. */
export async function destroy(api, led, id) {
  const s = await led.read(); if (!s?.instanceId || s.instanceId !== Number(id)) return {phase: 'refused', note: 'not the machine this skill rented'};
  await api('DELETE', `/api/v0/instances/${s.instanceId}/`);
  const left = mine(await instances(api), s).length; await led.save({...s, phase: left ? 'destroy_requested' : 'destroyed'});
  return {phase: left ? 'destroy_requested' : 'destroyed', instanceId: s.instanceId};
}
export async function addKey(api, led, pub) {
  const s = await led.read(); if (!s?.instanceId) return {phase: 'no_known_machine'};
  await api('POST', `/api/v0/instances/${s.instanceId}/ssh/`, {ssh_key: pub.trim()}); return {phase: 'ssh_key_added'};
}

async function main([cmd, planPath, extra]) {
  if (!['search', 'create', 'status', 'stop', 'destroy', 'ssh-key'].includes(cmd) || !planPath) { console.error('rent.mjs search|create|status|stop|destroy|ssh-key PLAN.json [instance id | public key file]'); process.exit(2); }
  const file = resolve(planPath), p = checkPlan(JSON.parse(await readFile(file, 'utf8'))), led = ledger(join(dirname(file), `${p.label}.ledger.json`));
  let key = process.env.VAST_API_KEY; if (!key && cmd !== 'search') key = await readFile(join(homedir(), '.config/vastai/vast_api_key'), 'utf8').then(x => x.trim(), () => '');
  if (!key && cmd !== 'search') { console.log(JSON.stringify({phase: 'no_api_key'})); process.exit(3); }
  const api = client({fetch, key});
  const once = async f => { const l = join(dirname(file), `${p.label}.lock`); const h = await open(l, 'wx').catch(() => { throw Error(`another run holds ${l}`); }); try { return await f(); } finally { await h.close(); await unlink(l); } };
  const r = cmd === 'search' ? await search(api, p) : await once(async () => cmd === 'create' ? create(api, p, led) : cmd === 'status' ? status(api, led) : cmd === 'stop' ? stop(api, led)
    : cmd === 'destroy' ? destroy(api, led, extra) : addKey(api, led, await readFile(extra, 'utf8')));
  console.log(JSON.stringify(r, null, 1));
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main(process.argv.slice(2)).catch(e => { console.error(e.message); process.exit(1); });
