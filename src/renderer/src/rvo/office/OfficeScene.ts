// Scène Pixi.js du bureau RVO — style original « Retro Low Poly » (§8.1.1, §8.2).
//
// Tout est dessiné en formes polygonales simples (aucun asset upstream, aucune texture externe).
// Une seule instance Pixi ; le décor statique est dessiné une fois, seuls les personnages, écrans
// et indicateurs sont redessinés. Les animations sont une CONSÉQUENCE des états publiés par le
// moteur : la scène ne déclenche jamais de traitement.
// Polyfill sans eval : la CSP RVO interdit 'unsafe-eval' (même approche que la scène upstream).
import 'pixi.js/unsafe-eval';
import { Application, Container, Graphics, Matrix, Polygon, Text } from 'pixi.js';
import { STATE_INFO, progressRatio, stateLabel, type Animation, type WorkerId, type WorkerSnapshot } from '@shared/rvo/contracts';
import { ROLES, ROLE_ORDER, type RoleDef } from '@shared/rvo/roles';
import { LOGICAL_H, LOGICAL_W, ROOM, depthOf, fitScale, iso, type Pt } from '@shared/rvo/iso';
import { tunisParts } from '@shared/rvo/time';

export type TargetKind = 'worker' | 'pc' | 'error' | 'cabinet' | 'clock' | 'board' | 'floor';
export interface SceneTarget { kind: TargetKind; worker?: WorkerId }

export interface SceneCallbacks {
  onHover(target: SceneTarget | null, client: Pt): void;
  onSelect(target: SceneTarget, client: Pt): void;
  onContext(target: SceneTarget, client: Pt): void;
}

export interface SceneState {
  snapshots: Record<WorkerId, WorkerSnapshot>;
  selected: WorkerId | null;
  reducedMotion: boolean;
  zoom: number;
  linkDown: boolean;
  boardLines: Array<{ text: string; level: 'info' | 'warning' | 'error' }>;
  archives: number;
}

const PAL = {
  wallL: 0xd4c5a4, wallR: 0xc2b28f, wallTop: 0xe4d8bd, base: 0x8a7a5c,
  floorA: 0xb9aa8b, floorB: 0xb1a283, grout: 0xa39475,
  wood: 0x9b6a3d, woodTop: 0xb07d4c, woodDark: 0x7a5230,
  crt: 0xd4d3cc, crtL: 0xbebdb5, crtR: 0xa9a8a0, screenOff: 0x2d3b3a, screenOn: 0x1d4b45,
  navy: 0x253751, ink: 0x1f1a14, cream: 0xfff6d8, paper: 0xf4efe0,
  skin: 0xc99b72, skinShade: 0xb3865f, chair: 0x4a4f57, chairDark: 0x363a40,
  glass: 0x9fc3c9, metal: 0x8c9196, plant: 0x4f8a4b, pot: 0xa0522d, alert: 0xc8372d, warn: 0xd98e04, ok: 0x2f8f4e
};

type Face = [Pt, Pt, Pt, Pt];

function flat(points: Pt[]): number[] {
  return points.flatMap((p) => [p.x, p.y]);
}

/** Boîte isométrique à faces planes (haut, gauche/avant, droite). Retourne la face avant gauche. */
function box(g: Graphics, c: number, r: number, w: number, d: number, z0: number, h: number, top: number, left: number, right: number, line = 0x00000022): Face {
  const z1 = z0 + h;
  const T = [iso(c, r, z1), iso(c + w, r, z1), iso(c + w, r + d, z1), iso(c, r + d, z1)];
  const L: Face = [iso(c, r + d, z1), iso(c + w, r + d, z1), iso(c + w, r + d, z0), iso(c, r + d, z0)];
  const R = [iso(c + w, r, z1), iso(c + w, r + d, z1), iso(c + w, r + d, z0), iso(c + w, r, z0)];
  g.poly(flat(L)).fill(left).stroke({ width: 1, color: line & 0xffffff, alpha: 0.25 });
  g.poly(flat(R)).fill(right).stroke({ width: 1, color: line & 0xffffff, alpha: 0.25 });
  g.poly(flat(T)).fill(top).stroke({ width: 1, color: line & 0xffffff, alpha: 0.25 });
  return L;
}

/** Point paramétrique (u le long de la largeur, v vers le bas) sur une face. */
function onFace(f: Face, u: number, v: number): Pt {
  const [a, b, , d] = f;
  return { x: a.x + (b.x - a.x) * u + (d.x - a.x) * v, y: a.y + (b.y - a.y) * u + (d.y - a.y) * v };
}

function subFace(f: Face, u0: number, v0: number, u1: number, v1: number): Face {
  return [onFace(f, u0, v0), onFace(f, u1, v0), onFace(f, u1, v1), onFace(f, u0, v1)];
}

/** Décalage horizontal des étiquettes pour qu'aucune ne recouvre un autre personnage. */
const LABEL_DX: Partial<Record<WorkerId, number>> = { manager: -46, assistant: -10 };

/** Durée du « pouce levé » après un succès (bref, §8.4). */
const SUCCESS_MS = 3000;

interface DeskDef { c: number; r: number; w: number; d: number; mon: number }
const DESKS: Record<WorkerId, DeskDef> = {
  kpi:       { c: 1.4, r: 2.7, w: 1.9, d: 0.9, mon: 0.45 },
  vibration: { c: 4.6, r: 2.7, w: 1.9, d: 0.9, mon: 0.45 },
  maximo:    { c: 7.8, r: 2.7, w: 1.9, d: 0.9, mon: 0.45 },
  manager:   { c: 9.4, r: 7.0, w: 2.3, d: 1.0, mon: 0.5 },
  assistant: { c: 2.2, r: 7.2, w: 1.9, d: 0.9, mon: 0.45 }
};

interface WorkerView {
  role: RoleDef;
  root: Container;
  desk: Graphics;
  screen: Graphics;
  screenFace: Face;
  body: Graphics;
  halo: Graphics;
  label: Container;
  labelBg: Graphics;
  labelTitle: Text;
  labelState: Text;
  bar: Graphics;
  errorIcon: Container;
  snap: WorkerSnapshot | null;
  anim: Animation;
  since: number;
}

export class OfficeScene {
  private app = new Application();
  private world = new Container();
  private workers = new Map<WorkerId, WorkerView>();
  private boardText: Text | null = null;
  private boardMarks = new Graphics();
  private clockHands = new Graphics();
  private cabinetBadge: Text | null = null;
  private linkVeil = new Graphics();
  private frame = 0;
  private acc = 0;
  private state: SceneState | null = null;
  private ready = false;
  private destroyed = false;
  private host: HTMLElement;
  private cb: SceneCallbacks;
  private ro: ResizeObserver | null = null;
  private onVis = () => { if (document.hidden) this.app.ticker?.stop(); else this.app.ticker?.start(); };
  private lastMinute = -1;

  constructor(host: HTMLElement, cb: SceneCallbacks) {
    this.host = host;
    this.cb = cb;
  }

  async init(): Promise<void> {
    await this.app.init({
      background: 0x2a3446, antialias: true, resizeTo: this.host,
      resolution: Math.min(window.devicePixelRatio || 1, 2), autoDensity: true, powerPreference: 'low-power'
    });
    if (this.destroyed) { this.app.destroy(true); return; }
    this.app.canvas.setAttribute('aria-hidden', 'true');
    this.app.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.host.appendChild(this.app.canvas);
    this.world.sortableChildren = true;
    this.app.stage.addChild(this.world);
    this.app.stage.eventMode = 'static';
    this.buildStatic();
    for (const id of ROLE_ORDER) this.buildWorker(ROLES[id]);
    this.world.addChild(this.linkVeil);
    this.linkVeil.zIndex = 100000;
    this.layout();
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(this.host);
    document.addEventListener('visibilitychange', this.onVis);
    this.app.ticker.maxFPS = 30;
    this.app.ticker.add((t) => this.tick(t.deltaMS));
    this.ready = true;
    if (this.state) this.update(this.state);
  }

  destroy(): void {
    this.destroyed = true;
    this.ro?.disconnect();
    document.removeEventListener('visibilitychange', this.onVis);
    if (this.ready) this.app.destroy(true, { children: true });
  }

  private layout() {
    const w = this.host.clientWidth || LOGICAL_W;
    const h = this.host.clientHeight || LOGICAL_H;
    const f = fitScale(w, h, this.state?.zoom ?? 1);
    this.world.scale.set(f.scale);
    this.world.position.set(f.x, f.y);
    this.app.stage.hitArea = this.app.screen;
  }

  /** Textes nets malgré la mise à l'échelle de la scène. */
  private crisp<T extends Text>(t: T): T {
    t.resolution = Math.min(4, (window.devicePixelRatio || 1) * 2);
    return t;
  }

  private interactive(c: Container, poly: Pt[], target: SceneTarget) {
    c.eventMode = 'static';
    c.cursor = 'pointer';
    c.hitArea = new Polygon(flat(poly));
    c.on('pointerover', (e) => this.cb.onHover(target, { x: e.client.x, y: e.client.y }));
    c.on('pointermove', (e) => this.cb.onHover(target, { x: e.client.x, y: e.client.y }));
    c.on('pointerout', (e) => this.cb.onHover(null, { x: e.client.x, y: e.client.y }));
    c.on('pointertap', (e) => { if (e.button === 0) this.cb.onSelect(target, { x: e.client.x, y: e.client.y }); });
    c.on('rightclick', (e) => this.cb.onContext(target, { x: e.client.x, y: e.client.y }));
  }

  // ── Décor statique ─────────────────────────────────────────────────────────
  private buildStatic() {
    const bg = new Graphics();
    bg.zIndex = -10000;
    // Sol carrelé simple
    for (let c = 0; c < ROOM.cols; c++) {
      for (let r = 0; r < ROOM.rows; r++) {
        bg.poly(flat([iso(c, r), iso(c + 1, r), iso(c + 1, r + 1), iso(c, r + 1)])).fill((c + r) % 2 ? PAL.floorA : PAL.floorB).stroke({ width: 1, color: PAL.grout, alpha: 0.6 });
      }
    }
    // Murs bas (gauche : col=0 ; droit : row=0)
    const H = ROOM.wall;
    bg.poly(flat([iso(0, 0, H), iso(0, ROOM.rows, H), iso(0, ROOM.rows, 0), iso(0, 0, 0)])).fill(PAL.wallL);
    bg.poly(flat([iso(0, 0, H), iso(ROOM.cols, 0, H), iso(ROOM.cols, 0, 0), iso(0, 0, 0)])).fill(PAL.wallR);
    // Chant supérieur et plinthes
    bg.poly(flat([iso(0, 0, H), iso(0, ROOM.rows, H), iso(-0.25, ROOM.rows, H), iso(-0.25, -0.25, H)])).fill(PAL.wallTop);
    bg.poly(flat([iso(-0.25, -0.25, H), iso(ROOM.cols, -0.25, H), iso(ROOM.cols, 0, H), iso(0, 0, H)])).fill(PAL.wallTop);
    bg.poly(flat([iso(0, 0, 8), iso(0, ROOM.rows, 8), iso(0, ROOM.rows, 0), iso(0, 0, 0)])).fill(PAL.base);
    bg.poly(flat([iso(0, 0, 8), iso(ROOM.cols, 0, 8), iso(ROOM.cols, 0, 0), iso(0, 0, 0)])).fill(PAL.base);
    // Fenêtre (mur droit)
    const win = [iso(8.2, 0, 112), iso(10.8, 0, 112), iso(10.8, 0, 44), iso(8.2, 0, 44)];
    bg.poly(flat(win)).fill(0x9cc4d8).stroke({ width: 4, color: 0xf2ecdc });
    bg.moveTo(iso(9.5, 0, 112).x, iso(9.5, 0, 112).y).lineTo(iso(9.5, 0, 44).x, iso(9.5, 0, 44).y).stroke({ width: 3, color: 0xf2ecdc });
    bg.moveTo(iso(8.2, 0, 78).x, iso(8.2, 0, 78).y).lineTo(iso(10.8, 0, 78).x, iso(10.8, 0, 78).y).stroke({ width: 3, color: 0xf2ecdc });
    bg.poly(flat([iso(8.4, 0, 60), iso(9.3, 0, 60), iso(9.3, 0, 48), iso(8.4, 0, 48)])).fill({ color: 0x7c9a6a, alpha: 0.6 });
    // Porte d'entrée (mur gauche, près de l'assistant)
    const door = [iso(0, 8.4, 96), iso(0, 9.7, 96), iso(0, 9.7, 0), iso(0, 8.4, 0)];
    bg.poly(flat(door)).fill(PAL.woodDark).stroke({ width: 3, color: 0x5d3e22 });
    const knob = iso(0, 9.45, 46);
    bg.circle(knob.x, knob.y, 2.5).fill(0xd9b35a);
    // Luminaires (plafond suggéré par des plafonniers simples sur les murs)
    for (const c of [3, 6.5]) {
      const p = iso(c, 0, 124);
      bg.ellipse(p.x, p.y, 16, 5).fill(0xfbf3d6).stroke({ width: 1, color: 0x9a8c6c });
    }
    this.world.addChild(bg);

    // Cloison vitrée du bureau du chef (séparé)
    const part = new Graphics();
    part.zIndex = depthOf(8.3, 6.0, -5);
    const pz = 62;
    const glassA = [iso(8.3, 6.0, pz), iso(12, 6.0, pz), iso(12, 6.0, 0), iso(8.3, 6.0, 0)];
    part.poly(flat(glassA)).fill({ color: PAL.glass, alpha: 0.35 }).stroke({ width: 2, color: PAL.woodDark });
    for (const c of [9.5, 10.7]) part.moveTo(iso(c, 6.0, pz).x, iso(c, 6.0, pz).y).lineTo(iso(c, 6.0, 0).x, iso(c, 6.0, 0).y).stroke({ width: 2, color: PAL.woodDark });
    this.world.addChild(part);
    const part2 = new Graphics();
    part2.zIndex = depthOf(8.3, 8.6, -5);
    const glassB = [iso(8.3, 6.0, pz), iso(8.3, 7.6, pz), iso(8.3, 7.6, 0), iso(8.3, 6.0, 0)];
    part2.poly(flat(glassB)).fill({ color: PAL.glass, alpha: 0.35 }).stroke({ width: 2, color: PAL.woodDark });
    // Ouverture de porte puis retour de cloison
    const glassC = [iso(8.3, 8.9, pz), iso(8.3, ROOM.rows, pz), iso(8.3, ROOM.rows, 0), iso(8.3, 8.9, 0)];
    part2.poly(flat(glassC)).fill({ color: PAL.glass, alpha: 0.35 }).stroke({ width: 2, color: PAL.woodDark });
    this.world.addChild(part2);

    // Plante
    const plant = new Graphics();
    plant.zIndex = depthOf(11.4, 1.0);
    box(plant, 11.1, 0.6, 0.6, 0.6, 0, 18, 0xb4663a, PAL.pot, 0x8a4524);
    const pc = iso(11.4, 0.9, 18);
    plant.poly([pc.x - 16, pc.y, pc.x - 4, pc.y - 34, pc.x + 2, pc.y]).fill(PAL.plant);
    plant.poly([pc.x - 6, pc.y, pc.x + 6, pc.y - 42, pc.x + 10, pc.y]).fill(0x5f9d58);
    plant.poly([pc.x + 2, pc.y, pc.x + 18, pc.y - 30, pc.x + 14, pc.y]).fill(0x447a40);
    this.world.addChild(plant);

    this.buildCabinet();
    this.buildClock();
    this.buildBoard();
  }

  private buildCabinet() {
    const g = new Graphics();
    const c = new Container();
    c.zIndex = depthOf(0.75, 5.6);
    const front = box(g, 0, 4.4, 0.75, 1.5, 0, 98, 0x9aa1a6, PAL.metal, 0x767b80);
    // L'armoire est contre le mur gauche : sa face visible est le côté droit (col+w).
    const side: Face = [iso(0.75, 4.4, 98), iso(0.75, 5.9, 98), iso(0.75, 5.9, 0), iso(0.75, 4.4, 0)];
    for (let i = 0; i < 4; i++) {
      const f = subFace(side, 0.08, 0.06 + i * 0.235, 0.92, 0.25 + i * 0.235);
      g.poly(flat(f)).fill(0x9da3a8).stroke({ width: 1, color: 0x5d6166 });
      const h = onFace(side, 0.5, 0.13 + i * 0.235);
      g.rect(h.x - 5, h.y - 1, 10, 3).fill(0x4d5155);
    }
    void front;
    c.addChild(g);
    const badge = new Text({ text: '0', style: { fontFamily: 'Segoe UI, system-ui, sans-serif', fontSize: 10, fontWeight: '700', fill: PAL.ink } });
    this.crisp(badge);
    const bp = onFace(side, 0.5, -0.12);
    const bb = new Graphics().roundRect(bp.x - 14, bp.y - 8, 28, 16, 3).fill(PAL.cream).stroke({ width: 1, color: PAL.ink });
    badge.anchor.set(0.5);
    badge.position.set(bp.x, bp.y);
    c.addChild(bb, badge);
    this.cabinetBadge = badge;
    this.interactive(c, [iso(0, 4.4, 120), iso(0.75, 4.4, 98), iso(0.75, 5.9, 98), iso(0.75, 5.9, 0), iso(0, 5.9, 0), iso(0, 4.4, 30)], { kind: 'cabinet' });
    this.world.addChild(c);
  }

  private buildClock() {
    const c = new Container();
    c.zIndex = -9000;
    const center = iso(0, 2.2, 98);
    const g = new Graphics();
    // Cadran sur le plan du mur gauche (cisaillement -0.5)
    const face = new Container();
    face.setFromMatrix(new Matrix(1, -0.5, 0, 1, center.x, center.y));
    g.circle(0, 0, 17).fill(0xf8f4e8).stroke({ width: 3, color: PAL.navy });
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.moveTo(Math.sin(a) * 13, -Math.cos(a) * 13).lineTo(Math.sin(a) * 15.5, -Math.cos(a) * 15.5).stroke({ width: 1.5, color: PAL.ink });
    }
    face.addChild(g, this.clockHands);
    c.addChild(face);
    this.interactive(c, [{ x: center.x - 20, y: center.y - 14 }, { x: center.x + 20, y: center.y - 34 }, { x: center.x + 20, y: center.y + 16 }, { x: center.x - 20, y: center.y + 36 }], { kind: 'clock' });
    this.world.addChild(c);
    this.drawClockHands();
  }

  private drawClockHands() {
    const p = tunisParts(new Date());
    if (p.mm === this.lastMinute) return;
    this.lastMinute = p.mm;
    const g = this.clockHands;
    g.clear();
    const ha = (((p.hh % 12) + p.mm / 60) / 12) * Math.PI * 2;
    const ma = (p.mm / 60) * Math.PI * 2;
    g.moveTo(0, 0).lineTo(Math.sin(ha) * 8, -Math.cos(ha) * 8).stroke({ width: 2.5, color: PAL.ink });
    g.moveTo(0, 0).lineTo(Math.sin(ma) * 12, -Math.cos(ma) * 12).stroke({ width: 1.5, color: PAL.ink });
    g.circle(0, 0, 1.8).fill(PAL.alert);
  }

  private buildBoard() {
    const c = new Container();
    c.zIndex = -9000;
    const tl = iso(3.4, 0, 118);
    const plane = new Container();
    plane.setFromMatrix(new Matrix(1, 0.5, 0, 1, tl.x, tl.y));
    const W = 3.6 * 32; // largeur projetée en x
    const g = new Graphics();
    g.rect(0, 0, W, 62).fill(0x2f4a3a).stroke({ width: 3, color: PAL.woodDark });
    const title = new Text({ text: 'ÉVÉNEMENTS', style: { fontFamily: 'Segoe UI, system-ui, sans-serif', fontSize: 8, fontWeight: '700', fill: 0xf2ecdc, letterSpacing: 1 } });
    this.crisp(title);
    title.position.set(5, 3);
    const body = new Text({ text: '', style: { fontFamily: 'Consolas, monospace', fontSize: 6.5, fill: 0xe8e4d4, lineHeight: 9 } });
    this.crisp(body);
    body.position.set(12, 15);
    plane.addChild(g, this.boardMarks, title, body);
    this.boardText = body;
    c.addChild(plane);
    const br = iso(3.4 + 3.6, 0, 118);
    this.interactive(c, [tl, br, { x: br.x, y: br.y + 62 }, { x: tl.x, y: tl.y + 62 }], { kind: 'board' });
    this.world.addChild(c);
  }

  // ── Postes et personnages ──────────────────────────────────────────────────
  private buildWorker(role: RoleDef) {
    const d = DESKS[role.id];
    const root = new Container();
    root.sortableChildren = true;
    this.world.addChild(root);

    const deskC = new Container();
    deskC.zIndex = depthOf(d.c + d.w / 2, d.r + d.d / 2);
    const desk = new Graphics();
    // Plateau + pieds
    box(desk, d.c + 0.05, d.r + 0.05, 0.12, 0.12, 0, 34, PAL.woodDark, PAL.woodDark, PAL.woodDark);
    box(desk, d.c + d.w - 0.17, d.r + 0.05, 0.12, 0.12, 0, 34, PAL.woodDark, PAL.woodDark, PAL.woodDark);
    box(desk, d.c, d.r + d.d - 0.12, d.w, 0.12, 0, 34, PAL.woodDark, PAL.wood, PAL.woodDark);
    box(desk, d.c, d.r, d.w, d.d, 34, 5, PAL.woodTop, PAL.wood, PAL.woodDark);
    // Unité centrale + CRT gris clair
    const mc = d.c + d.w / 2 - d.mon;
    box(desk, mc - 0.05, d.r + 0.12, d.mon * 2 + 0.1, 0.55, 39, 6, 0xdedcd4, PAL.crtL, PAL.crtR);
    const screenFace = box(desk, mc, d.r + 0.1, d.mon * 2, 0.5, 45, 40, PAL.crt, PAL.crtL, PAL.crtR);
    box(desk, mc + 0.2, d.r, d.mon * 2 - 0.4, 0.15, 51, 30, 0xc5c4bc, 0xbab9b1, 0xa09f97);
    // Clavier et souris
    box(desk, mc - 0.05, d.r + d.d - 0.3, d.mon * 2 + 0.1, 0.22, 39, 2, 0xe6e4dc, 0xcfcdc5, 0xb9b7af);
    const ms = iso(mc + d.mon * 2 + 0.25, d.r + d.d - 0.2, 40);
    desk.ellipse(ms.x, ms.y, 4, 2.5).fill(0xe6e4dc).stroke({ width: 1, color: 0x8e8c85 });
    // Accessoires selon le rôle
    if (role.id === 'manager') {
      const pp = iso(d.c + 0.25, d.r + 0.3, 39);
      desk.rect(pp.x - 8, pp.y - 4, 16, 6).fill(PAL.paper).stroke({ width: 1, color: 0x9a9483 });
      const mug = iso(d.c + d.w - 0.25, d.r + 0.6, 39);
      desk.rect(mug.x - 3, mug.y - 8, 6, 8).fill(0xffffff).stroke({ width: 1, color: PAL.navy });
    } else if (role.id === 'assistant') {
      const tray = iso(d.c + 0.2, d.r + 0.45, 39);
      desk.rect(tray.x - 9, tray.y - 6, 18, 6).fill(0x8b5ca8).stroke({ width: 1, color: 0x5b3a70 });
      desk.rect(tray.x - 7, tray.y - 9, 14, 3).fill(PAL.paper);
    } else {
      const fold = iso(d.c + 0.15, d.r + 0.4, 39);
      desk.rect(fold.x - 8, fold.y - 5, 16, 5).fill(0xd9b35a).stroke({ width: 1, color: 0x8a6d2a });
    }
    const screen = new Graphics();
    deskC.addChild(desk, screen);
    root.addChild(deskC);

    // Écran actif = face avant du CRT, avec cadre
    const inner = subFace(screenFace, 0.1, 0.12, 0.9, 0.84);

    const charC = new Container();
    charC.zIndex = depthOf(role.seat.col, role.seat.row, 10);
    const halo = new Graphics();
    const body = new Graphics();
    charC.addChild(halo, body);
    root.addChild(charC);

    // Étiquette (nom, état, étape, progression) au-dessus du personnage
    const label = new Container();
    label.zIndex = 50000;
    const labelBg = new Graphics();
    const labelTitle = new Text({ text: `${role.code} ${role.title}`, style: { fontFamily: 'Segoe UI, system-ui, sans-serif', fontSize: 11, fontWeight: '700', fill: PAL.ink } });
    this.crisp(labelTitle);
    const labelState = new Text({ text: '', style: { fontFamily: 'Segoe UI, system-ui, sans-serif', fontSize: 10, fill: 0x3b342a } });
    this.crisp(labelState);
    const bar = new Graphics();
    labelTitle.position.set(8, 4);
    labelState.position.set(8, 19);
    label.addChild(labelBg, labelTitle, labelState, bar);
    this.world.addChild(label);

    const errorIcon = new Container();
    const eg = new Graphics().circle(0, 0, 9).fill(PAL.alert).stroke({ width: 2, color: 0xffffff });
    const et = new Text({ text: '!', style: { fontFamily: 'Segoe UI, system-ui, sans-serif', fontSize: 13, fontWeight: '900', fill: 0xffffff } });
    this.crisp(et);
    et.anchor.set(0.5);
    errorIcon.addChild(eg, et);
    errorIcon.visible = false;
    errorIcon.zIndex = 50001;
    this.world.addChild(errorIcon);

    const s = iso(role.seat.col, role.seat.row);
    // Hit areas sans chevauchement ambigu : personnage (silhouette) et PC (moniteur).
    this.interactive(charC, [{ x: s.x - 20, y: s.y + 8 }, { x: s.x - 20, y: s.y - 52 }, { x: s.x - 6, y: s.y - 82 }, { x: s.x + 16, y: s.y - 82 }, { x: s.x + 24, y: s.y - 52 }, { x: s.x + 24, y: s.y + 8 }], { kind: 'worker', worker: role.id });
    const mon = [iso(mc, d.r + 0.1, 85), iso(mc + d.mon * 2, d.r + 0.1, 85), iso(mc + d.mon * 2, d.r + 0.6, 85), iso(mc + d.mon * 2, d.r + 0.6, 45), iso(mc, d.r + 0.6, 45)];
    this.interactive(deskC, mon, { kind: 'pc', worker: role.id });
    this.interactive(errorIcon, [{ x: -11, y: -11 }, { x: 11, y: -11 }, { x: 11, y: 11 }, { x: -11, y: 11 }], { kind: 'error', worker: role.id });

    this.workers.set(role.id, { role, root, desk, screen, screenFace: inner, body, halo, label, labelBg, labelTitle, labelState, bar, errorIcon, snap: null, anim: 'idle', since: 0 });
  }

  // ── Mise à jour pilotée par les événements ─────────────────────────────────
  update(state: SceneState): void {
    const zoomChanged = this.state?.zoom !== state.zoom;
    this.state = state;
    if (!this.ready) return;
    if (zoomChanged) this.layout();
    for (const [id, v] of this.workers) {
      const snap = state.snapshots[id];
      const anim: Animation = state.linkDown ? 'offline' : STATE_INFO[snap.state].animation;
      const changed = v.snap !== snap || v.anim !== anim;
      if (!v.snap || v.snap.state !== snap.state) v.since = performance.now();
      v.snap = snap;
      v.anim = anim;
      if (changed) { this.drawLabel(v, state); this.drawScreen(v); }
      this.drawBody(v);
      this.drawHalo(v, state.selected === id);
    }
    if (this.boardText) {
      this.boardText.text = state.boardLines.slice(0, 5).map((l) => (l.text.length > 27 ? l.text.slice(0, 26) + '…' : l.text)).join('\n') || 'Aucun événement';
      const m = this.boardMarks;
      m.clear();
      state.boardLines.slice(0, 5).forEach((l, i) => m.rect(5, 16.5 + i * 9, 4, 4).fill(l.level === 'error' ? PAL.alert : l.level === 'warning' ? PAL.warn : 0x8fd19e));
    }
    if (this.cabinetBadge) this.cabinetBadge.text = String(state.archives);
    this.linkVeil.clear();
    if (state.linkDown) this.linkVeil.rect(0, 0, LOGICAL_W, LOGICAL_H).fill({ color: 0x404040, alpha: 0.28 });
  }

  private drawLabel(v: WorkerView, state: SceneState) {
    const snap = v.snap!;
    const s = iso(v.role.seat.col, v.role.seat.row);
    const info = STATE_INFO[snap.state];
    const ratio = progressRatio(snap.progress);
    const pct = ratio !== null ? ` ${Math.round(ratio * 100)} %` : snap.progress ? ' …' : '';
    const label = state.linkDown ? `⌁ Liaison interrompue` : `${info.icon} ${stateLabel(snap.state, snap.mode)}${pct}`;
    v.labelState.text = label.length > 30 ? label.slice(0, 29) + '…' : label;
    const w = Math.max(v.labelTitle.width, v.labelState.width) + 16;
    const h = 40;
    const x = Math.round(s.x - w / 2 + 2 + (LABEL_DX[v.role.id] ?? 0));
    const y = Math.round(s.y - 92 - h);
    v.label.position.set(x, y);
    v.labelBg.clear();
    v.labelBg.roundRect(0, 0, w, h, 2).fill(PAL.cream).stroke({ width: 1.5, color: PAL.ink });
    v.labelBg.rect(0, 0, 4, h).fill(v.role.capColor);
    const px = w / 2 - (LABEL_DX[v.role.id] ?? 0);
    v.labelBg.poly([px - 5, h, px + 5, h, px, h + 6]).fill(PAL.cream).stroke({ width: 1.5, color: PAL.ink });
    v.labelBg.rect(px - 4, h - 1, 8, 2).fill(PAL.cream);
    v.bar.clear();
    if (snap.state === 'RUNNING' && snap.progress) {
      v.bar.rect(8, 34, w - 16, 3).fill(0xd9d0b4);
      if (ratio !== null) v.bar.rect(8, 34, (w - 16) * ratio, 3).fill(PAL.navy);
      else v.bar.rect(8 + ((this.frame * 6) % Math.max(1, w - 40)), 34, 24, 3).fill(PAL.navy); // indéterminé
    }
    const failed = snap.state === 'FAILED' && !state.linkDown;
    v.errorIcon.visible = failed;
    if (failed) v.errorIcon.position.set(x + w + 4, y + 6);
  }

  private drawHalo(v: WorkerView, selected: boolean) {
    const s = iso(v.role.seat.col, v.role.seat.row);
    v.halo.clear();
    if (selected) v.halo.ellipse(s.x + 2, s.y + 2, 30, 13).fill({ color: 0xffe066, alpha: 0.35 }).stroke({ width: 2, color: 0xf0b400 });
    else v.halo.ellipse(s.x + 2, s.y + 2, 22, 9).fill({ color: 0x000000, alpha: 0.12 });
  }

  private drawScreen(v: WorkerView) {
    const g = v.screen;
    const f = v.screenFace;
    const st = v.snap?.state ?? 'IDLE';
    g.clear();
    const off = v.anim === 'offline' || st === 'UNKNOWN';
    const active = st === 'RUNNING' || st === 'WAITING_REVIEW' || st === 'WAITING_INPUT' || st === 'WAITING_AUTH';
    g.poly(flat(f)).fill(off ? 0x5c5f60 : active ? PAL.screenOn : PAL.screenOff);
    if (off) return;
    const a = active ? 1 : 0.45;
    const P = (u: number, vv: number) => onFace(f, u, vv);
    const line = (u0: number, v0: number, u1: number, v1: number, color: number, width = 1) => {
      const p0 = P(u0, v0), p1 = P(u1, v1);
      g.moveTo(p0.x, p0.y).lineTo(p1.x, p1.y).stroke({ width, color, alpha: a });
    };
    const quad = (u0: number, v0: number, u1: number, v1: number, color: number) => g.poly(flat([P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)])).fill({ color, alpha: a });
    if (st === 'WAITING_AUTH') {
      quad(0.2, 0.25, 0.8, 0.75, 0xe8e4d4);
      quad(0.28, 0.38, 0.72, 0.48, 0xffffff);
      quad(0.28, 0.55, 0.72, 0.65, 0xffffff);
      return;
    }
    const ph = this.frame % 8;
    switch (v.role.screen) {
      case 'grid':
        for (let i = 1; i < 5; i++) line(0.05, i * 0.12, 0.95, i * 0.12, 0x7fc8a9);
        for (let j = 1; j < 4; j++) line(j * 0.25, 0.05, j * 0.25, 0.55, 0x7fc8a9);
        [0.3, 0.55, 0.4, 0.75, 0.5].forEach((h, i) => quad(0.1 + i * 0.17, 0.95 - h * 0.35, 0.2 + i * 0.17, 0.95, i === (active ? ph % 5 : -1) ? 0xffe066 : 0x2878dc));
        break;
      case 'signal': {
        let prev = P(0.04, 0.5);
        for (let i = 1; i <= 24; i++) {
          const u = 0.04 + (i / 24) * 0.92;
          const y = 0.45 + Math.sin(i * 1.3 + (active ? ph : 0)) * 0.22 * (i % 5 === 0 ? 1.5 : 1);
          const p = P(u, y);
          g.moveTo(prev.x, prev.y).lineTo(p.x, p.y).stroke({ width: 1, color: 0xffd24a, alpha: a });
          prev = p;
        }
        line(0.04, 0.85, 0.96, 0.6, 0x7fc8a9);
        break;
      }
      case 'list':
        for (let i = 0; i < 6; i++) {
          const y = 0.1 + i * 0.14;
          line(0.18, y + 0.04, 0.9, y + 0.04, 0xcfe8da);
          quad(0.05, y, 0.12, y + 0.08, i === 2 || i === 4 ? 0xd98e04 : 0x26a36b);
        }
        if (active) quad(0.03, 0.08 + (ph % 6) * 0.14, 0.97, 0.2 + (ph % 6) * 0.14, 0xffffff);
        break;
      case 'brief':
        [0x2878dc, 0xe4ad22, 0x26a36b, 0x8b5ca8].forEach((c, i) => {
          const u = 0.06 + (i % 2) * 0.47, vv = 0.08 + Math.floor(i / 2) * 0.46;
          quad(u, vv, u + 0.41, vv + 0.38, 0x24324a);
          quad(u, vv, u + 0.41, vv + 0.08, c);
          line(u + 0.05, vv + 0.2, u + 0.35, vv + 0.2, 0xdfe6f0);
          line(u + 0.05, vv + 0.3, u + 0.25, vv + 0.3, 0xdfe6f0);
        });
        break;
      case 'mail':
        for (let i = 0; i < 4; i++) {
          const y = 0.08 + i * 0.13;
          quad(0.05, y, 0.14, y + 0.08, 0xf0e6c8);
          line(0.18, y + 0.04, 0.55, y + 0.04, 0xe0d6f0);
        }
        for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) quad(0.62 + i * 0.085, 0.1 + j * 0.15, 0.69 + i * 0.085, 0.21 + j * 0.15, (i + j) % 3 === 0 ? 0xb59bc4 : 0x3b3352);
        line(0.05, 0.7, 0.95, 0.7, 0x8b5ca8, 2);
        break;
    }
  }

  /** Personnage stylisé vu de dos, assis face à son PC ; pose selon l'animation. */
  private drawBody(v: WorkerView) {
    const g = v.body;
    g.clear();
    const s = iso(v.role.seat.col, v.role.seat.row);
    const reduced = this.state?.reducedMotion ?? false;
    const f = reduced ? 0 : this.frame;
    const anim: Animation = v.anim === 'success' && performance.now() - v.since > SUCCESS_MS ? 'idle' : v.anim;
    const grey = anim === 'offline';
    const col = (c: number) => (grey ? 0x8c8c8c : c);
    const x = s.x, y = s.y;
    // Siège : piètement, assise, dossier bas
    g.moveTo(x - 10, y + 4).lineTo(x + 12, y - 4).stroke({ width: 2, color: col(PAL.chairDark) });
    g.moveTo(x - 8, y - 6).lineTo(x + 10, y + 4).stroke({ width: 2, color: col(PAL.chairDark) });
    g.rect(x - 1, y - 18, 3, 16).fill(col(PAL.chairDark));
    g.poly([x - 16, y - 20, x + 2, y - 29, x + 20, y - 20, x + 2, y - 11]).fill(col(PAL.chair));
    const lean = anim === 'rest' ? -3 : 0;
    const bob = anim === 'idle' && !reduced ? (Math.floor(f / 6) % 2) : 0;
    const tilt = anim === 'error' ? 2 : anim === 'look' || anim === 'read' ? 1 : 0;
    // Torse (trapèze anguleux)
    const shoulderY = y - 50 + lean + bob;
    g.poly([x - 13, y - 20, x + 15, y - 20, x + 14, shoulderY + 6, x + 9, shoulderY, x - 7, shoulderY, x - 12, shoulderY + 6]).fill(col(v.role.shirtColor)).stroke({ width: 1, color: 0x000000, alpha: 0.25 });
    g.poly([x - 12, shoulderY + 6, x - 7, shoulderY, x - 3, shoulderY + 24, x - 12, y - 20]).fill({ color: 0x000000, alpha: 0.1 });
    // Dossier du siège devant le bas du dos
    g.poly([x - 12, y - 18, x + 14, y - 18, x + 13, y - 36, x - 11, y - 36]).fill(col(PAL.chair)).stroke({ width: 1, color: col(PAL.chairDark) });
    // Bras selon la pose
    const arm = (sx: number, sy: number, ex: number, ey: number) => g.moveTo(sx, sy).lineTo(ex, ey).stroke({ width: 5, color: col(v.role.shirtColor), cap: 'round' });
    const hand = (hx: number, hy: number) => g.circle(hx, hy, 3).fill(col(PAL.skin));
    const ls = { x: x - 9, y: shoulderY + 4 }, rs = { x: x + 12, y: shoulderY + 4 };
    switch (anim) {
      case 'typing': {
        const t1 = f % 2 ? -2 : 0, t2 = f % 2 ? 0 : -2;
        arm(ls.x, ls.y, x + 2, y - 33 + t1); hand(x + 3, y - 34 + t1);
        arm(rs.x, rs.y, x + 18, y - 38 + t2); hand(x + 19, y - 39 + t2);
        break;
      }
      case 'raise_hand':
        arm(ls.x, ls.y, x + 2, y - 33); hand(x + 3, y - 34);
        arm(rs.x, rs.y, rs.x + 6, shoulderY - 26 - (f % 4 < 2 ? 0 : 2)); hand(rs.x + 6, shoulderY - 28 - (f % 4 < 2 ? 0 : 2));
        break;
      case 'success':
        arm(ls.x, ls.y, x + 2, y - 33); hand(x + 3, y - 34);
        arm(rs.x, rs.y, rs.x + 10, shoulderY - 12); g.circle(rs.x + 10, shoulderY - 13, 3.5).fill(col(PAL.skin));
        g.rect(rs.x + 9, shoulderY - 21, 2.5, 6).fill(col(PAL.skin));
        break;
      case 'read': case 'folder': {
        arm(ls.x, ls.y, x - 2, y - 38); arm(rs.x, rs.y, x + 14, y - 42);
        const paper = anim === 'read' ? PAL.paper : 0xd9b35a;
        g.poly([x - 6, y - 46, x + 14, y - 52, x + 18, y - 38, x - 2, y - 32]).fill(col(paper)).stroke({ width: 1, color: 0x7a6a4a });
        hand(x - 2, y - 38); hand(x + 14, y - 42);
        break;
      }
      case 'auth':
        arm(ls.x, ls.y, x + 2, y - 33); hand(x + 3, y - 34);
        arm(rs.x, rs.y, x + 24, y - 34); hand(x + 25, y - 35);
        break;
      case 'error':
        arm(ls.x, ls.y, x - 6, y - 24); arm(rs.x, rs.y, x + 18, y - 24);
        break;
      case 'rest':
        arm(ls.x, ls.y, x - 10, y - 26); arm(rs.x, rs.y, x + 18, y - 26);
        break;
      default:
        arm(ls.x, ls.y, x + 1, y - 31); hand(x + 2, y - 32);
        arm(rs.x, rs.y, x + 17, y - 35); hand(x + 18, y - 36);
    }
    // Tête (hexagone) et casquette colorée avec visière orientée vers l'écran
    const hx = x + 2 + tilt, hy = shoulderY - 11;
    g.poly([hx - 8, hy - 4, hx - 4, hy - 10, hx + 5, hy - 10, hx + 9, hy - 3, hx + 6, hy + 7, hx - 5, hy + 7]).fill(col(PAL.skin)).stroke({ width: 1, color: 0x000000, alpha: 0.2 });
    g.poly([hx - 8, hy - 2, hx - 5, hy + 7, hx - 1, hy + 7, hx - 3, hy - 4]).fill(col(PAL.skinShade));
    g.poly([hx - 9, hy - 3, hx - 6, hy - 12, hx + 1, hy - 15, hx + 8, hy - 12, hx + 10, hy - 4]).fill(col(v.role.capColor)).stroke({ width: 1, color: 0x000000, alpha: 0.3 });
    g.poly([hx + 3, hy - 6, hx + 15, hy - 10, hx + 15, hy - 7, hx + 6, hy - 3]).fill(col(v.role.capColor));
    g.poly([hx + 3, hy - 6, hx + 15, hy - 10, hx + 15, hy - 7, hx + 6, hy - 3]).fill({ color: 0x000000, alpha: 0.2 });
    if (anim === 'offline') g.alpha = 0.6; else g.alpha = 1;
  }

  private tick(dt: number) {
    if (!this.state) return;
    this.acc += dt;
    if (this.acc < 125) return; // ~8 images/s pour les sprites
    this.acc = 0;
    this.frame++;
    this.drawClockHands();
    if (this.state.reducedMotion) return;
    for (const v of this.workers.values()) {
      if (v.anim === 'typing' || v.anim === 'raise_hand' || v.anim === 'idle' || v.anim === 'success') this.drawBody(v);
      if (v.snap?.state === 'RUNNING') { this.drawScreen(v); if (v.snap.progress && progressRatio(v.snap.progress) === null && this.state) this.drawLabel(v, this.state); }
    }
  }
}
