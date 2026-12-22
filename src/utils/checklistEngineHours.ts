import { getEngineComponentRank, sortEngineComponents, type EngineDisplayComponent } from './engineComponentOrder';

export interface EngineReading extends EngineDisplayComponent {
  component_id: string;
  hours: number | null;
  source: 'snapshot' | 'comment' | 'missing' | 'unreadable';
}

const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const side = '(?:babord|tribord|bd|bb|tb|generatrice|generateur|groupe(?: electrogene)?|ge)';
const number = '(?:\\d{1,3}(?:[ \\u00a0]\\d{3})+|\\d+)(?:[.,]\\d+)?';

/** Only explicit side/value pairs are recovered; conflicting values remain unknown. */
export function recoverCommentHours(notes: string[]): Map<number, number> {
  const candidates = new Map<number, Set<number>>();
  for (const raw of notes) {
    const text = normalize(raw);
    const consumed: [number, number][] = [];
    for (const pattern of [new RegExp(`\\b(${number})\\s*(?:h(?:eures?)?\\s*)?(${side})\\b`, 'g'), new RegExp(`\\b(${side})\\s*[:=,]?\\s*(${number})\\s*(?:h(?:eures?)?)?\\b`, 'g')]) {
      for (const match of text.matchAll(pattern)) {
        const start = match.index!;
        const end = start + match[0].length;
        if (consumed.some(([a, b]) => start < b && end > a)) continue;
        if (/[\d.,-]/.test(text[start - 1] || '')) continue;
        consumed.push([start, end]);
        const firstIsNumber = /^\d/.test(match[1]);
        const label = firstIsNumber ? match[2] : match[1];
        const value = Number((firstIsNumber ? match[1] : match[2]).replace(/[\s\u00a0]/g, '').replace(',', '.'));
        const rank = /^(bd|bb)$/.test(label) ? 0 : label === 'tb' ? 1 : label === 'ge' || label.startsWith('groupe') ? 2 : getEngineComponentRank(label);
        if (rank > 2 || !Number.isFinite(value) || value < 0) continue;
        const values = candidates.get(rank) || new Set<number>();
        values.add(value);
        candidates.set(rank, values);
      }
    }
  }
  return new Map([...candidates].filter(([, values]) => values.size === 1).map(([rank, values]) => [rank, [...values][0]]));
}

export function buildChecklistEngineReadings(snapshot: unknown, catalog: readonly EngineDisplayComponent[], notes: string[]): EngineReading[] {
  const saved = Array.isArray(snapshot) ? snapshot.filter(e => e && typeof e.component_id === 'string' && typeof e.hours === 'number' && Number.isFinite(e.hours) && e.hours >= 0) : [];
  const recovered = recoverCommentHours(notes);
  const unreadable = notes.some(note => /illisible|non lisible|pas lisible|unreadable/.test(normalize(note)));
  const components: EngineDisplayComponent[] = [...catalog];
  for (const reading of saved) if (!components.some(c => (c.id ?? c.component_id) === reading.component_id)) components.push(reading);
  // A historical explicit side is useful even if the component was since removed.
  for (const rank of recovered.keys()) if (!components.some(c => getEngineComponentRank(c.component_type, c.component_name) === rank)) components.push({ component_id: `historical-${rank}`, component_type: ['Moteur bâbord', 'Moteur tribord', 'Générateur'][rank] });
  return sortEngineComponents(components).map(c => {
    const id = c.id ?? c.component_id!;
    const reading = saved.find(e => e.component_id === id);
    const rank = getEngineComponentRank(c.component_type, c.component_name);
    const sameSide = components.filter(e => getEngineComponentRank(e.component_type, e.component_name) === rank).length;
    const commentHours = sameSide === 1 ? recovered.get(rank) : undefined;
    return { ...c, component_id: id, hours: reading ? reading.hours : commentHours ?? null, source: reading ? 'snapshot' : commentHours !== undefined ? 'comment' : unreadable ? 'unreadable' : 'missing' };
  });
}

export function buildEngineHoursSnapshot(hours: Record<string, number | undefined>, catalog: readonly EngineDisplayComponent[]) {
  return Object.entries(hours).filter(([, value]) => typeof value === 'number' && Number.isFinite(value) && value >= 0).map(([id, value]) => {
    const engine = catalog.find(e => e.id === id);
    if (!engine) throw new Error('Équipement introuvable : les heures ne peuvent pas être enregistrées. Rechargez les moteurs.');
    return { component_id: id, component_name: engine.component_name || 'Moteur', component_type: engine.component_type || '', hours: value! };
  });
}