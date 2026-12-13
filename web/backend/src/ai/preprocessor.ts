const ENGLISH_STOPWORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'am', 'an', 'and',
  'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being', 'below',
  'between', 'both', 'but', 'by', 'can', 'cannot', 'could', 'did', 'do', 'does',
  'doing', 'down', 'during', 'each', 'few', 'for', 'from', 'further', 'had',
  'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'herself', 'him', 'himself',
  'his', 'how', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself', 'me',
  'more', 'most', 'my', 'myself', 'no', 'nor', 'not', 'of', 'off', 'on', 'once',
  'only', 'or', 'other', 'ought', 'our', 'ours', 'ourselves', 'out', 'over', 'own',
  'same', 'she', 'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their',
  'theirs', 'them', 'themselves', 'then', 'there', 'these', 'they', 'this', 'those',
  'through', 'to', 'too', 'under', 'until', 'up', 'very', 'was', 'we', 'were',
  'what', 'when', 'where', 'which', 'while', 'who', 'whom', 'why', 'with', 'would',
  'you', 'your', 'yours', 'yourself', 'please', 'help', 'sir', 'madam', 'complaint',
  'dear', 'thanks', 'urgent',
]);

export function cleanText(text: string): string {
  if (!text.trim()) return '';
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenize(text: string): string[] {
  const cleaned = cleanText(text);
  if (!cleaned) return [];
  return cleaned.split(/\s+/).filter((t) => t.length > 1);
}

export function stem(word: string): string {
  if (word.length <= 3) return word;
  let w = word.toLowerCase();

  if (w.endsWith('sses')) w = w.slice(0, -2);
  else if (w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (!w.endsWith('ss') && w.endsWith('s') && !w.endsWith('us') && !w.endsWith('is')) {
    w = w.slice(0, -1);
  }

  if (w.endsWith('eed')) {
    if (w.length > 4) w = w.slice(0, -1);
  } else if (w.endsWith('ed')) {
    if (w.length > 4) w = w.slice(0, -2);
  } else if (w.endsWith('ing')) {
    if (w.length > 5) w = w.slice(0, -3);
  }

  if (w.endsWith('ation')) w = `${w.slice(0, -5)}ate`;
  else if (w.endsWith('tion')) w = `${w.slice(0, -4)}t`;
  else if (w.endsWith('ment')) w = w.slice(0, -4);
  else if (w.endsWith('ance') || w.endsWith('ence')) w = w.slice(0, -4);
  else if (w.endsWith('able') || w.endsWith('ible')) w = w.slice(0, -4);

  return w;
}

export function preprocessText(text: string): string[] {
  return tokenize(text)
    .filter((t) => !ENGLISH_STOPWORDS.has(t))
    .map(stem);
}

export function generateNGrams(tokens: string[], n = 2): string[] {
  if (tokens.length < n) return [];
  const result: string[] = [];
  for (let i = 0; i <= tokens.length - n; i += 1) {
    result.push(tokens.slice(i, i + n).join('_'));
  }
  return result;
}

export function extractBagOfTerms(text: string): string[] {
  const processed = preprocessText(text);
  const bigrams = generateNGrams(processed, 2);
  return [...processed, ...bigrams];
}
