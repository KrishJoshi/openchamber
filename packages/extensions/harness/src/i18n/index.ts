import { DICTIONARIES } from './locales.ts';
import { en, type MessageKey, type Messages } from './messages/en.ts';

export type Translate = (key: MessageKey, values?: Record<string, string>) => string;

const dictionaryFor = (locale: string): Messages => (
  DICTIONARIES.get(locale) ?? DICTIONARIES.get(locale.split('-')[0] ?? '') ?? en
);

export const createTranslator = (locale: string): Translate => {
  const messages = dictionaryFor(locale);
  return (key, values = {}) => messages[key].replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
};
