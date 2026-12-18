/** Shared display-only engine naming: never rewrite the stored component name. */
export interface EngineDisplayComponent {
  id?: string;
  component_id?: string;
  component_name?: string | null;
  component_type?: string | null;
  componentName?: string | null;
  componentType?: string | null;
  name?: string | null;
  type?: string | null;
}

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const nameOf = (c: EngineDisplayComponent) => (c.component_name ?? c.componentName ?? c.name ?? '').trim();
const typeOf = (c: EngineDisplayComponent) => c.component_type ?? c.componentType ?? c.type ?? '';

export function getEngineComponentRank(...values: (string | null | undefined)[]): number {
  const text = normalize(values.filter(Boolean).join(' '));
  if (/\btribord\b|\bstarboard\b|\btb\b/.test(text)) return 1;
  if (/\bbabord\b|\bport\b|\bbb\b/.test(text)) return 0;
  if (/generat|generator|genset/.test(text)) return 2;
  return 3;
}

function rankOf(c: EngineDisplayComponent): number {
  const rank = getEngineComponentRank(typeOf(c));
  return rank === 3 ? getEngineComponentRank(nameOf(c)) : rank;
}

function resolve(c: EngineDisplayComponent, catalog: readonly EngineDisplayComponent[]): EngineDisplayComponent {
  const id = c.component_id ?? c.id;
  const current = id ? catalog.find(item => item.id === id) : undefined;
  return current ? { ...c, component_name: nameOf(current), component_type: typeOf(current) } : c;
}

/** Preserve the configured name and add the side only if it is not already explicit. */
export function getEngineDisplayName(c: EngineDisplayComponent, catalog: readonly EngineDisplayComponent[] = []): string {
  const component = resolve(c, catalog);
  const name = nameOf(component);
  const rank = rankOf(component);
  if (rank === 0 || rank === 1) {
    const side = rank === 0 ? 'bâbord' : 'tribord';
    const explicitSide = rank === 0 ? /\bbabord\b/ : /\btribord\b/;
    if (explicitSide.test(normalize(name))) return name;
    if (!name || /^(moteur|engine)$/i.test(name)) return `Moteur ${side}`;
    return `${name} — ${side}`;
  }
  if (rank === 2) {
    if (!name || /^(generatrice|generateur|generator|genset)$/.test(normalize(name))) return 'Génératrice';
    if (/generatrice|generateur/.test(normalize(name))) return name;
    return `${name} — Génératrice`;
  }
  return name || typeOf(component) || 'Moteur';
}

export function compareEngineComponents(a: EngineDisplayComponent, b: EngineDisplayComponent): number {
  return rankOf(a) - rankOf(b) || nameOf(a).localeCompare(nameOf(b));
}

export function sortEngineComponents<T extends EngineDisplayComponent>(components: readonly T[], catalog: readonly EngineDisplayComponent[] = []): T[] {
  return [...components].sort((a, b) => compareEngineComponents(resolve(a, catalog), resolve(b, catalog)));
}
