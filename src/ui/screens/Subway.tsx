import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, newId, nowIso, type Ride } from '../../db/db';
import { BrandRow, Icon, TabBar, TopoHeader } from '../kit';
import { lineById, lineStrip, loadSubway, progress, ridePath, station, type RidePath, type SubwayData, type SubwayLine, type SubwayProgress } from '../../subway/subway';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The Subway tab: a map of every station on top, the line you're riding as a strip below. */
export function Subway() {
  const [data, setData] = useState<SubwayData>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    loadSubway()
      .then((d) => live && setData(d))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);
  const rides = useLiveQuery(() => db.rides.orderBy('date').reverse().toArray(), []);
  if (failed) return <p style={{ padding: 24 }}>The subway map didn't load. Check your connection and open this tab again.</p>;
  if (!data || !rides) return <p style={{ padding: 24 }}>Unfolding the subway map…</p>;
  return <SubwayScreen data={data} rides={rides} />;
}

function SubwayScreen({ data, rides }: { data: SubwayData; rides: Ride[] }) {
  const prog = useMemo(() => progress(data, rides), [data, rides]);
  const [lineId, setLineId] = useState(() => rides[0]?.line ?? data.lines[0].id);
  const line = lineById(data, lineId) ?? data.lines[0];
  const [from, setFrom] = useState<string>();
  const [to, setTo] = useState<string>();
  const [date, setDate] = useState(today);
  const [miss, setMiss] = useState(false);
  const pending = from && to ? ridePath(data, line.id, from, to) : undefined;

  const pickLine = (id: string) => {
    setLineId(id);
    setFrom(undefined);
    setTo(undefined);
    setMiss(false);
  };
  const tap = (id: string) => {
    setMiss(false);
    if (!from || (from && to)) {
      setFrom(id);
      setTo(undefined);
    } else if (id === from) {
      setFrom(undefined);
    } else if (ridePath(data, line.id, from, id)) {
      setTo(id);
    } else {
      setMiss(true);
    }
  };
  const save = async () => {
    if (!from || !to || !pending) return;
    await db.rides.add({ id: newId(), line: line.id, from, to, date: date || today(), path: pending.path, stopped: pending.stopped, createdAt: nowIso() });
    setFrom(undefined);
    setTo(undefined);
  };

  const pct = prog.total ? (prog.reached / prog.total) * 100 : 0;
  return (
    <div className="screen subway">
      <TopoHeader moon={false}>
        <BrandRow />
        <span className="stack" style={{ gap: 4 }}>
          <span className="eyebrow">New York City subway</span>
          <h1 style={{ fontSize: 30 }}>
            {prog.reached} <span className="muted" style={{ fontSize: 18, fontWeight: 600 }}>of {prog.total} stations</span>
          </h1>
        </span>
        <div className="bar" role="progressbar" aria-label="Stations reached" aria-valuenow={prog.reached} aria-valuemin={0} aria-valuemax={prog.total} style={{ background: 'var(--night-line)' }}>
          <span style={{ width: `${pct}%` }} />
        </div>
        <span className="muted" style={{ fontSize: 13 }}>
          {prog.stoppedAt} stopped at · {prog.reached - prog.stoppedAt} passed through · {rides.length} {rides.length === 1 ? 'ride' : 'rides'}
        </span>
      </TopoHeader>
      <main className="pad stack" style={{ paddingTop: 16, gap: 16 }}>
        <SubwayMap data={data} rides={rides} prog={prog} line={line} pending={pending} from={from} onTap={tap} />
        <LineChips data={data} prog={prog} selected={line.id} onPick={pickLine} />
        <LineStrip line={line} data={data} prog={prog} from={from} to={to} pending={pending} miss={miss} onTap={tap} />
        <RideList data={data} rides={rides} />
      </main>
      {from && to && pending ? (
        <div className="savebar" role="region" aria-label="New ride">
          <span className="stack" style={{ gap: 2, flex: 1, minWidth: 0 }}>
            <span className="row" style={{ gap: 6 }}>
              <Bullet line={line} size={22} />
              <b className="ellipsis">
                {station(data, from).name} to {station(data, to).name}
              </b>
            </span>
            <span className="muted" style={{ fontSize: 12 }}>
              {pending.stopped.length} stops{pending.path.length > pending.stopped.length ? `, ${pending.path.length - pending.stopped.length} passed through` : ''}
            </span>
          </span>
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Ride date" style={{ width: 132, height: 40 }} />
          <button className="btn small primary" onClick={save}>
            Save ride
          </button>
        </div>
      ) : (
        <TabBar active="subway" />
      )}
    </div>
  );
}

const SHUTTLES = new Set(['GS', 'FS', 'H']);
/** "4 train", or a shuttle's own name. */
export const lineLabel = (l: SubwayLine) => (SHUTTLES.has(l.id) ? l.name : `${l.id} train`);

export function Bullet({ line, size = 28 }: { line: SubwayLine; size?: number }) {
  const label = SHUTTLES.has(line.id) ? 'S' : line.id;
  return (
    <span className="bullet" aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.55, background: line.color, color: line.text }}>
      {label}
    </span>
  );
}

function LineChips({ data, prog, selected, onPick }: { data: SubwayData; prog: SubwayProgress; selected: string; onPick: (id: string) => void }) {
  return (
    <div className="scroll-x line-chips" role="group" aria-label="Lines">
      {data.lines.map((l) => {
        const p = prog.byLine.get(l.id)!;
        return (
          <button key={l.id} className="line-chip" aria-pressed={l.id === selected} aria-label={`${lineLabel(l)}: ${p.reached} of ${p.total} stations`} onClick={() => onPick(l.id)}>
            <Bullet line={l} size={30} />
            <span className="muted" style={{ fontSize: 11 }}>
              {p.reached}/{p.total}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function LineStrip({ line, data, prog, from, to, pending, miss, onTap }: { line: SubwayLine; data: SubwayData; prog: SubwayProgress; from?: string; to?: string; pending?: RidePath; miss: boolean; onTap: (id: string) => void }) {
  const segments = useMemo(() => lineStrip(line), [line]);
  const onPath = new Set(pending?.path);
  const stops = new Set(pending?.stopped);
  const hint = miss ? `No ${SHUTTLES.has(line.id) ? 'shuttle' : lineLabel(line)} runs between those two. Pick a station on the same branch.` : !from ? 'Tap the station where you got on.' : !to ? 'Now tap where you got off.' : 'Save the ride below, or tap a station to start over.';
  return (
    <section className="card strip" aria-label={`${lineLabel(line)} stations`}>
      <div className="row between">
        <span className="row" style={{ gap: 8 }}>
          <Bullet line={line} />
          <span className="stack" style={{ gap: 0 }}>
            <b style={{ fontSize: 16 }}>{lineLabel(line)}</b>
            {!SHUTTLES.has(line.id) && <span className="muted" style={{ fontSize: 12 }}>{line.name}</span>}
          </span>
        </span>
        <span className="muted" style={{ fontSize: 12 }}>
          {prog.byLine.get(line.id)!.reached}/{prog.byLine.get(line.id)!.total}
        </span>
      </div>
      <p className={miss ? 'strip-hint miss' : 'strip-hint'} role="status">
        {hint}
      </p>
      {segments.map((seg, si) => (
        <ol key={si} className="strip-list" style={{ ['--line' as string]: line.color }}>
          {seg.from && <li className="strip-branch">Branch from {station(data, seg.from).name}</li>}
          {seg.stops.map((id) => {
            const state = prog.states.get(id);
            const role = id === from ? 'Got on' : id === to ? 'Got off' : onPath.has(id) ? (stops.has(id) ? 'Stops' : 'Runs through') : undefined;
            const cls = ['strip-stop', state ?? 'none', onPath.has(id) ? 'pending' : '', stops.has(id) ? 'stop' : onPath.has(id) ? 'skip' : ''].join(' ');
            return (
              <li key={id} className={cls}>
                <button onClick={() => onTap(id)} aria-pressed={id === from || id === to}>
                  <span className="strip-dot" />
                  <span className="strip-name">{station(data, id).name}</span>
                  {role ? <span className="strip-tag now">{role}</span> : state ? <span className="strip-tag">{state === 'stopped' ? 'Stopped' : 'Passed'}</span> : null}
                </button>
              </li>
            );
          })}
        </ol>
      ))}
    </section>
  );
}

function RideList({ data, rides }: { data: SubwayData; rides: Ride[] }) {
  if (!rides.length) return null;
  return (
    <section className="card" aria-label="Your rides">
      <h2 style={{ fontSize: 18 }}>Your rides</h2>
      {rides.map((r) => {
        const line = lineById(data, r.line);
        const name = (id: string) => (data.stations[id] ? station(data, id).name : 'a closed station');
        return (
          <div key={r.id} className="row" style={{ minHeight: 44, gap: 10 }}>
            {line && <Bullet line={line} size={24} />}
            <span className="stack" style={{ gap: 0, flex: 1, minWidth: 0 }}>
              <b className="ellipsis" style={{ fontSize: 13 }}>
                {name(r.from)} to {name(r.to)}
              </b>
              <span className="muted" style={{ fontSize: 12 }}>
                {r.date} · {r.stopped.length} stops{r.path.length > r.stopped.length ? `, ${r.path.length - r.stopped.length} passed` : ''}
              </span>
            </span>
            <button className="icon-btn" aria-label={`Delete ride from ${name(r.from)} to ${name(r.to)}`} onClick={() => db.rides.delete(r.id)}>
              <Icon name="close" size={16} />
            </button>
          </div>
        );
      })}
    </section>
  );
}

/* ---------- Map ---------- */

const MAP_W = 1000;
const ASPECT = 1.1; // height / width of the map's frame

interface View {
  cx: number;
  cy: number;
  w: number;
}

function useProjection(data: SubwayData) {
  return useMemo(() => {
    const pts = Object.values(data.stations);
    const lats = pts.map((p) => p[1]);
    const lons = pts.map((p) => p[2]);
    const [minLat, maxLat, minLon, maxLon] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
    const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
    const scale = MAP_W / ((maxLon - minLon) * k);
    const xy = new Map<string, [number, number]>();
    for (const [id, [, lat, lon]] of Object.entries(data.stations)) xy.set(id, [(lon - minLon) * k * scale, (maxLat - lat) * scale]);
    return { xy, height: (maxLat - minLat) * scale };
  }, [data]);
}

function fit(points: [number, number][], pad = 1.15): View {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const w = Math.max(x1 - x0, (y1 - y0) / ASPECT, 120) * pad;
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w };
}

function SubwayMap({ data, rides, prog, line, pending, from, onTap }: { data: SubwayData; rides: Ride[]; prog: SubwayProgress; line: SubwayLine; pending?: RidePath; from?: string; onTap: (id: string) => void }) {
  const { xy, height } = useProjection(data);
  const pt = (id: string) => xy.get(id);
  const whole = useMemo<View>(() => fit([...xy.values()], 1.04), [xy]);
  const [view, setView] = useState<View>(() => (prog.reached ? fit([...prog.states.keys()].map((id) => xy.get(id)!), 1.3) : whole));
  const drag = useRef<{ x: number; y: number; v: View; moved: boolean; id: number } | undefined>(undefined);
  const svg = useRef<SVGSVGElement>(null);

  const linePath = (ids: string[]) =>
    ids
      .map((id) => pt(id))
      .filter(Boolean)
      .map((p, i) => `${i ? 'L' : 'M'}${p![0].toFixed(1)} ${p![1].toFixed(1)}`)
      .join(' ');

  const network = useMemo(() => data.lines.map((l) => ({ l, d: l.patterns.map(linePath).join(' ') })), [data, xy]); // eslint-disable-line react-hooks/exhaustive-deps
  const ridden = useMemo(() => rides.map((r) => ({ id: r.id, color: lineById(data, r.line)?.color ?? '#23301f', d: linePath(r.path) })), [rides, data, xy]); // eslint-disable-line react-hooks/exhaustive-deps
  const lineIds = useMemo(() => new Set(line.patterns.flat()), [line]);

  const h = view.w * ASPECT;
  const r = view.w / 220; // dot radius that reads the same at any zoom
  const sw = view.w / 330;

  const zoom = (f: number) => setView((v) => ({ ...v, w: Math.min(whole.w * 1.4, Math.max(60, v.w * f)) }));
  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    drag.current = { x: e.clientX, y: e.clientY, v: view, moved: false, id: e.pointerId };
  };
  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 6) return;
    if (!d.moved) svg.current?.setPointerCapture?.(e.pointerId);
    d.moved = true;
    const px = d.v.w / (svg.current?.clientWidth || 360);
    setView({ ...d.v, cx: d.v.cx - dx * px, cy: d.v.cy - dy * px });
  };
  const onUp = () => {
    // Let the click that follows a drag through only if the pointer didn't move.
    setTimeout(() => (drag.current = undefined), 0);
  };
  const click = (id: string) => {
    if (drag.current?.moved) return;
    onTap(id);
  };

  return (
    <section className="map-card" aria-label="Subway map">
      <svg
        ref={svg}
        className="subway-map"
        viewBox={`${(view.cx - view.w / 2).toFixed(1)} ${(view.cy - h / 2).toFixed(1)} ${view.w.toFixed(1)} ${h.toFixed(1)}`}
        role="img"
        aria-label={`Map of ${prog.total} subway stations: ${prog.stoppedAt} stopped at, ${prog.reached - prog.stoppedAt} passed through`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <rect x={-MAP_W} y={-height} width={MAP_W * 3} height={height * 3} fill="transparent" />
        {network.map(({ l, d }) => (
          <path key={l.id} d={d} fill="none" stroke={l.color} strokeOpacity={l.id === line.id ? 0.55 : 0.18} strokeWidth={sw * (l.id === line.id ? 1.6 : 1)} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {ridden.map((x) => (
          <path key={x.id} d={x.d} fill="none" stroke={x.color} strokeWidth={sw * 3.2} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {pending && <path d={linePath(pending.path)} fill="none" stroke="var(--ink)" strokeWidth={sw * 2.4} strokeDasharray={`${sw * 4} ${sw * 3}`} strokeLinecap="round" />}
        {[...xy.entries()].map(([id, [x, y]]) => {
          const s = prog.states.get(id);
          const mine = lineIds.has(id);
          const pend = pending?.path.includes(id);
          if (s === 'stopped') return <circle key={id} cx={x} cy={y} r={r * 1.15} fill="var(--ink)" stroke="var(--card)" strokeWidth={sw * 0.8} />;
          if (s === 'passed' || (pend && !pending?.stopped.includes(id))) return <circle key={id} cx={x} cy={y} r={r} fill="var(--card)" stroke="var(--orange)" strokeWidth={sw * 1.2} />;
          return <circle key={id} cx={x} cy={y} r={mine || pend ? r * 0.85 : r * 0.55} fill={pend ? 'var(--ink)' : mine ? line.color : '#b7b09a'} />;
        })}
        {[...lineIds].map((id) => {
          const p = pt(id);
          if (!p) return null;
          return (
            <circle key={`hit-${id}`} cx={p[0]} cy={p[1]} r={r * 2.6} fill="transparent" style={{ cursor: 'pointer' }} onClick={() => click(id)}>
              <title>{station(data, id).name}</title>
            </circle>
          );
        })}
        {from && pt(from) && <circle cx={pt(from)![0]} cy={pt(from)![1]} r={r * 2} fill="none" stroke="var(--orange)" strokeWidth={sw * 1.6} />}
      </svg>
      <div className="map-tools">
        <button className="icon-btn" aria-label="Zoom in" onClick={() => zoom(0.7)}>
          <Icon name="plus" size={18} />
        </button>
        <button className="icon-btn" aria-label="Zoom out" onClick={() => zoom(1.4)}>
          <span style={{ fontWeight: 800, fontSize: 18, lineHeight: 1 }}>−</span>
        </button>
      </div>
      <div className="map-foot row" style={{ gap: 6 }}>
        <button className="chip small" onClick={() => setView(fit([...lineIds].map((id) => xy.get(id)!).filter(Boolean)))}>
          Show the {SHUTTLES.has(line.id) ? 'shuttle' : `${line.id} line`}
        </button>
        <button className="chip small" onClick={() => setView(whole)}>
          Whole city
        </button>
        <span className="map-key" aria-hidden="true">
          <i className="k-stop" /> stopped <i className="k-pass" /> passed
        </span>
      </div>
    </section>
  );
}
