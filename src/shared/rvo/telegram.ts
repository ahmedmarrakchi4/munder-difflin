// Passerelle Telegram simulée (§7A). Faux transport inspectable : aucun appel réseau, aucun envoi
// réel. Appairage local par code court, un seul utilisateur et chat privé autorisés, déduplication
// des update_id, réponses génériques sans donnée confidentielle, aucune mutation à distance.
import { TELEGRAM_COMMANDS, telegramCommandAction, type ActionId } from './commands';

export interface TgUpdate {
  update_id: number;
  from_id: number;
  chat_id: number;
  chat_type: 'private' | 'group' | 'supergroup' | 'channel';
  text: string;
  forwarded?: boolean;
}

export interface TgOutMessage { id: number; at: string; chat_id: number | null; text: string; category: string }
export interface TgLog { at: string; direction: 'in' | 'out' | 'rejected'; text: string; detail: string }

export interface TgDecision { reply: string | null; action: ActionId | null; rejected: string | null }

export class MockTelegram {
  enabled = false;
  muted = false;
  pairedUser: number | null = null;
  pairedChat: number | null = null;
  pairingCode: { code: string; expiresAt: number } | null = null;
  lastUpdateId = 0;
  outbox: TgOutMessage[] = [];
  log: TgLog[] = [];
  private sentKeys = new Set<string>();
  private seq = 1;

  constructor(private now: () => Date) {}

  createPairingCode(code: string, ttlMs = 5 * 60_000): string {
    this.pairingCode = { code, expiresAt: this.now().getTime() + ttlMs };
    return code;
  }

  revoke(): void {
    this.pairedUser = null;
    this.pairedChat = null;
    this.pairingCode = null;
    this.push('rejected', 'Accès révoqué localement', 'revocation');
  }

  private push(direction: TgLog['direction'], text: string, detail: string) {
    this.log.unshift({ at: this.now().toISOString(), direction, text, detail });
    if (this.log.length > 200) this.log.pop();
  }

  /** Traite une mise à jour entrante (faux transport). */
  handle(u: TgUpdate): TgDecision {
    if (!this.enabled) { this.push('rejected', u.text, 'Connecteur désactivé'); return { reply: null, action: null, rejected: 'Connecteur Telegram désactivé' }; }
    if (u.update_id <= this.lastUpdateId) { this.push('rejected', u.text, `update_id ${u.update_id} rejoué`); return { reply: null, action: null, rejected: 'Mise à jour déjà traitée' }; }
    this.lastUpdateId = u.update_id; // décision persistée avant avancement de l'offset
    if (u.chat_type !== 'private') { this.push('rejected', u.text, 'Groupe/canal refusé'); return { reply: null, action: null, rejected: 'Seul le chat privé appairé est autorisé' }; }
    if (u.forwarded) { this.push('rejected', u.text, 'Message transféré refusé'); return { reply: null, action: null, rejected: 'Commandes transférées refusées' }; }
    const text = u.text.trim();
    if (this.pairedUser === null) {
      const m = /^\/start\s+(\S+)$/.exec(text);
      const pc = this.pairingCode;
      if (m && pc && pc.code === m[1] && this.now().getTime() <= pc.expiresAt) {
        this.pairedUser = u.from_id; this.pairedChat = u.chat_id; this.pairingCode = null;
        this.push('in', '/start ••••', 'Appairage accepté (confirmé localement)');
        return this.reply('Appairage confirmé. Les notifications RVO restent génériques.', 'pairing', null);
      }
      this.push('rejected', text.startsWith('/start') ? '/start ••••' : text, m ? 'Code invalide ou périmé' : 'Compte non appairé');
      return { reply: null, action: null, rejected: m ? 'Code invalide ou périmé' : 'Compte inconnu' };
    }
    if (u.from_id !== this.pairedUser || u.chat_id !== this.pairedChat) { this.push('rejected', text, 'ID utilisateur/chat inconnu'); return { reply: null, action: null, rejected: 'Compte inconnu' }; }
    this.push('in', text, 'Accepté');
    const cmd = text.split(/\s+/)[0].toLowerCase();
    if (!(TELEGRAM_COMMANDS as readonly string[]).includes(cmd)) {
      if (/approuv|valide|envoie|publie|accepte/i.test(text)) {
        return this.reply('Cette décision ne peut pas être prise depuis Telegram. Ouvrez la revue locale dans RVO.', 'refus', null);
      }
      return this.reply('Demande reçue. Le manager l’examinera dans RVO (commandes : /help).', 'ack', null);
    }
    switch (cmd) {
      case '/help': case '/start': return this.reply(`Commandes : ${TELEGRAM_COMMANDS.join(' ')}. Aucune approbation à distance.`, 'aide', null);
      case '/mute': this.muted = true; return this.reply('Notifications suspendues.', 'reglage', null);
      case '/unmute': this.muted = false; return this.reply('Notifications réactivées.', 'reglage', null);
      case '/status': case '/tasks': return this.reply('RVO actif. Des éléments peuvent être à vérifier dans RVO.', 'statut', null);
      default: {
        const action = telegramCommandAction(cmd);
        return this.reply('Préparation demandée. Le résultat sera à consulter dans RVO.', 'preparation', action);
      }
    }
  }

  private reply(text: string, category: string, action: ActionId | null): TgDecision {
    this.send(text, category, null);
    return { reply: text, action, rejected: null };
  }

  /** Notification générique dédupliquée (clé unique). Ignorée si non appairé, désactivé ou en sourdine. */
  send(text: string, category: string, dedupeKey: string | null): boolean {
    if (!this.enabled || this.pairedChat === null) return false;
    if (dedupeKey) { if (this.sentKeys.has(dedupeKey)) return false; this.sentKeys.add(dedupeKey); }
    if (this.muted && category === 'notification') return false;
    const msg: TgOutMessage = { id: this.seq++, at: this.now().toISOString(), chat_id: this.pairedChat, text, category };
    this.outbox.unshift(msg);
    this.push('out', text, `faux transport — ${category}`);
    return true;
  }
}
