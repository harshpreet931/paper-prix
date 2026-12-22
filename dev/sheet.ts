import '../src/styles/tokens.css';
import '../src/styles/base.css';
import { createSheet } from '../src/ui/sheet';
const log: unknown[] = [];
const sheet = createSheet(document.getElementById('app')!, {
  onRace: r => { log.push(['race', r.track.name, r.settings]); }, onTrack: t => { log.push(['track', t?.name ?? null]); },
  onFirstInk: () => log.push(['ink']), onCue: c => log.push(['cue', c]), onMute: m => log.push(['mute', m]),
});
Object.assign(window, { sheet, log });
