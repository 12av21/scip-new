import { extractBagOfTerms } from './preprocessor.js';

export interface DocumentVector {
  id: string;
  vector: Map<string, number>;
  magnitude: number;
}

export class TfIdfVectorizer {
  private vocabulary = new Map<string, number>();
  private idfCache = new Map<string, number>();
  private totalDocuments = 0;

  fit(documents: Array<{ id: string; text: string }>): void {
    this.vocabulary.clear();
    this.idfCache.clear();
    this.totalDocuments = documents.length;

    for (const doc of documents) {
      const terms = new Set(extractBagOfTerms(doc.text));
      for (const term of terms) {
        this.vocabulary.set(term, (this.vocabulary.get(term) ?? 0) + 1);
      }
    }

    for (const [term, df] of this.vocabulary.entries()) {
      this.idfCache.set(term, Math.log((this.totalDocuments + 1) / (df + 1)) + 1);
    }
  }

  transform(text: string, id = ''): DocumentVector {
    const terms = extractBagOfTerms(text);
    const counts = new Map<string, number>();
    for (const term of terms) {
      counts.set(term, (counts.get(term) ?? 0) + 1);
    }

    const raw = new Map<string, number>();
    let sumSq = 0;
    const defaultIdf = Math.log(this.totalDocuments + 2) + 1;

    for (const [term, count] of counts.entries()) {
      const tf = 1 + Math.log(count);
      const idf = this.idfCache.get(term) ?? defaultIdf;
      const tfidf = tf * idf;
      raw.set(term, tfidf);
      sumSq += tfidf * tfidf;
    }

    const norm = Math.sqrt(sumSq);
    const normalized = new Map<string, number>();
    if (norm > 0) {
      for (const [term, val] of raw.entries()) {
        normalized.set(term, val / norm);
      }
    }

    return {
      id,
      vector: normalized,
      magnitude: norm > 0 ? 1 : 0,
    };
  }

  cosineSimilarity(vecA: DocumentVector, vecB: DocumentVector): number {
    if (vecA.magnitude === 0 || vecB.magnitude === 0) return 0;
    const [smaller, larger] =
      vecA.vector.size < vecB.vector.size
        ? [vecA.vector, vecB.vector]
        : [vecB.vector, vecA.vector];

    let dot = 0;
    for (const [term, valA] of smaller.entries()) {
      const valB = larger.get(term);
      if (valB !== undefined) dot += valA * valB;
    }
    return Math.min(1, Math.max(0, dot));
  }

  getMatchingTerms(vecA: DocumentVector, vecB: DocumentVector, topK = 5): string[] {
    const shared: Array<[string, number]> = [];
    for (const [term, valA] of vecA.vector.entries()) {
      const valB = vecB.vector.get(term);
      if (valB !== undefined) shared.push([term, valA * valB]);
    }
    return shared
      .sort((a, b) => b[1] - a[1])
      .slice(0, topK)
      .map(([t]) => t.replace(/_/g, ' '));
  }

  getTopKeywords(vec: DocumentVector, topK = 6): string[] {
    return Array.from(vec.vector.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, topK)
      .map(([t]) => t.replace(/_/g, ' '));
  }
}
