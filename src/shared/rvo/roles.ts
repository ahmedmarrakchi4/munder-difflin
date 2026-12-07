// Les cinq postes du bureau (cahier des charges §8.1). Les couleurs de casquette identifient
// le rôle, jamais l'état.
import type { WorkerId } from './contracts';

export interface RoleDef {
  id: WorkerId;
  code: string;
  title: string;
  service: string;
  capColor: number;
  capHex: string;
  shirtColor: number;
  screen: 'grid' | 'signal' | 'list' | 'brief' | 'mail';
  /** Position du siège (tuiles de la grille isométrique). */
  seat: { col: number; row: number };
  hint: string;
}

export const ROLES: Record<WorkerId, RoleDef> = {
  kpi: {
    id: 'kpi', code: '01', title: 'Spécialiste KPI', service: 'KPI Maintenance',
    capColor: 0x2878dc, capHex: '#2878DC', shirtColor: 0x8fa9c9, screen: 'grid',
    seat: { col: 2.0, row: 4.3 }, hint: 'Grille Excel et histogrammes'
  },
  vibration: {
    id: 'vibration', code: '02', title: 'Spécialiste Vibration', service: 'Vibration Monitoring',
    capColor: 0xe4ad22, capHex: '#E4AD22', shirtColor: 0xb7a27a, screen: 'signal',
    seat: { col: 5.2, row: 4.3 }, hint: 'Signal vibratoire et tendances'
  },
  maximo: {
    id: 'maximo', code: '03', title: 'Spécialiste Maximo', service: 'OT Maximo',
    capColor: 0x26a36b, capHex: '#26A36B', shirtColor: 0x8fb39d, screen: 'list',
    seat: { col: 8.4, row: 4.3 }, hint: 'Liste des OT et contrôle'
  },
  manager: {
    id: 'manager', code: '04', title: 'Reliability Manager', service: 'Coordination',
    capColor: 0x253751, capHex: '#253751', shirtColor: 0x5d6f8a, screen: 'brief',
    seat: { col: 10.3, row: 8.7 }, hint: 'Coordination et briefing'
  },
  assistant: {
    id: 'assistant', code: '05', title: 'Assistant administratif', service: 'Administration',
    capColor: 0x8b5ca8, capHex: '#8B5CA8', shirtColor: 0xb59bc4, screen: 'mail',
    seat: { col: 2.8, row: 8.8 }, hint: 'Emails, agenda et échéances'
  }
};

export const ROLE_ORDER: WorkerId[] = ['kpi', 'vibration', 'maximo', 'manager', 'assistant'];
