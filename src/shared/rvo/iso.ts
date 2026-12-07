// Projection isométrique 2:1 (§8.2) : x = (col-row)·tw/2 + originX ; y = (col+row)·th/2 + originY - z.
export const LOGICAL_W = 1280;
export const LOGICAL_H = 720;
export const TILE_W = 64;
export const TILE_H = 32;
export const ORIGIN = { x: 608, y: 196 };
export const ROOM = { cols: 12, rows: 10, wall: 132 };

export interface Pt { x: number; y: number }

export function iso(col: number, row: number, z = 0): Pt {
  return { x: (col - row) * (TILE_W / 2) + ORIGIN.x, y: (col + row) * (TILE_H / 2) + ORIGIN.y - z };
}

/** Tri de profondeur par coordonnée de pied : plus col+row est grand, plus l'objet est devant. */
export function depthOf(col: number, row: number, layerBias = 0): number {
  return Math.round((col + row) * 100) + layerBias;
}

/** Cadrage fixe de la caméra dans l'espace logique : pièce entière + étiquettes (pas de navigation). */
export const VIEW = { x: 262, y: 44, w: 760, h: 520 };

/** Échelle et décalage pour afficher la pièce dans une zone quelconque (letterbox, caméra fixe). */
export function fitScale(w: number, h: number, zoom = 1): { scale: number; x: number; y: number } {
  const scale = Math.max(0.1, Math.min(w / VIEW.w, h / VIEW.h)) * zoom;
  return { scale, x: (w - VIEW.w * scale) / 2 - VIEW.x * scale, y: (h - VIEW.h * scale) / 2 - VIEW.y * scale };
}

/** Coordonnées écran → logiques (pour positionner les infobulles React). */
export function toLogical(px: number, py: number, fit: { scale: number; x: number; y: number }): Pt {
  return { x: (px - fit.x) / fit.scale, y: (py - fit.y) / fit.scale };
}

/** Test point-dans-polygone (hit areas, tests sans Pixi). */
export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
