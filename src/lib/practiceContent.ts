import type { SceneDef, SentenceDeckDef, SentenceDef, TurnDef } from './types';

const sentenceModules = import.meta.glob<SentenceDeckDef>('../content/sentences/*.json', { eager: true, import: 'default' });
const sceneModules = import.meta.glob<SceneDef>('../content/conversations/*.json', { eager: true, import: 'default' });

export const SENTENCE_DECKS: SentenceDeckDef[] = Object.values(sentenceModules).sort((a, b) => a.order - b.order);
export const SCENES: SceneDef[] = Object.values(sceneModules).sort((a, b) => a.order - b.order);

export interface SentenceRow extends SentenceDef {
  deck: string;
}
export const SENTENCES: SentenceRow[] = SENTENCE_DECKS.flatMap((d) => d.sentences.map((s) => ({ ...s, deck: d.id })));
export const SENTENCES_BY_ID = new Map(SENTENCES.map((s) => [s.id, s]));
export const SCENES_BY_ID = new Map(SCENES.map((s) => [s.id, s]));

/** The whole sentence in furigana markup. */
export const sentenceJp = (s: Pick<SentenceDef, 'parts'>) => s.parts.join('');

/** "Where is the [station]?" -> "Where is the station?" */
export const plainEn = (en: string) => en.replace(/\[([^\]]*)\]/g, '$1');

/** Split the sentence markup around the gap: [before, gap, after]. */
export function splitGap(s: SentenceDef): [string, string, string] | null {
  if (!s.gap) return null;
  const jp = sentenceJp(s);
  const i = jp.indexOf(s.gap);
  if (i < 0) return null;
  return [jp.slice(0, i), s.gap, jp.slice(i + s.gap.length)];
}

const PLACEHOLDER = /\[\[(\w+)\]\]/g;

/** Fill [[name]] placeholders in a scene's turns from one variant. */
export function fillScene(scene: SceneDef, variantIndex: number): TurnDef[] {
  const v = scene.variants?.[variantIndex] ?? {};
  return scene.turns.map((t) => ({
    ...t,
    jp: t.jp.replace(PLACEHOLDER, (m, k: string) => v[k]?.[0] ?? m),
    en: t.en.replace(PLACEHOLDER, (m, k: string) => v[k]?.[1] ?? m),
  }));
}

export function placeholders(text: string): string[] {
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1]);
}
