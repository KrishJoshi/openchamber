export const highlighted = (text: string, needle: string): DocumentFragment => {
  const fragment = document.createDocumentFragment();
  const query = needle.trim().toLowerCase();
  if (!query) {
    fragment.append(text);
    return fragment;
  }
  const lower = text.toLowerCase();
  let from = 0;
  for (let at = lower.indexOf(query); at !== -1; at = lower.indexOf(query, from)) {
    if (at > from) fragment.append(text.slice(from, at));
    const mark = document.createElement('mark');
    mark.className = 'lv-mark';
    mark.textContent = text.slice(at, at + query.length);
    fragment.append(mark);
    from = at + query.length;
  }
  if (from < text.length) fragment.append(text.slice(from));
  return fragment;
};

export const span = (className: string, text: string | DocumentFragment): HTMLSpanElement => {
  const node = document.createElement('span');
  node.className = className;
  node.append(text);
  return node;
};

export const formatTime = (ts: string): string => {
  const parsed = Date.parse(ts);
  if (Number.isNaN(parsed)) return ts ? ts.slice(11, 23) : '';
  const date = new Date(parsed);
  const pad = (value: number, size = 2): string => String(value).padStart(size, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
};
