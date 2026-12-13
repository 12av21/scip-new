package com.example.ai

import kotlin.math.ln
import kotlin.math.sqrt

data class DocumentVector(
    val id: String,
    val vector: Map<String, Double>,
    val magnitude: Double
)

/**
 * SCIP AI/ML Foundation - TF-IDF Vectorizer & Cosine Similarity Engine
 */
class TfIdfVectorizer {
    private val vocabulary = mutableMapOf<String, Int>()
    private val idfCache = mutableMapOf<String, Double>()
    private var totalDocuments: Int = 0

    @Synchronized
    fun fit(documents: List<Pair<String, String>>) {
        vocabulary.clear()
        idfCache.clear()
        totalDocuments = documents.size

        for ((_, text) in documents) {
            val terms = Preprocessor.extractBagOfTerms(text).toSet()
            for (term in terms) {
                vocabulary[term] = (vocabulary[term] ?: 0) + 1
            }
        }

        for ((term, df) in vocabulary) {
            idfCache[term] = ln((totalDocuments + 1.0) / (df + 1.0)) + 1.0
        }
    }

    @Synchronized
    fun addDocument(text: String) {
        totalDocuments += 1
        val terms = Preprocessor.extractBagOfTerms(text).toSet()
        for (term in terms) {
            val newDf = (vocabulary[term] ?: 0) + 1
            vocabulary[term] = newDf
            idfCache[term] = ln((totalDocuments + 1.0) / (newDf + 1.0)) + 1.0
        }
    }

    fun transform(text: String, id: String = ""): DocumentVector {
        val terms = Preprocessor.extractBagOfTerms(text)
        val termCounts = mutableMapOf<String, Int>()
        for (term in terms) {
            termCounts[term] = (termCounts[term] ?: 0) + 1
        }

        val rawMap = mutableMapOf<String, Double>()
        var sumOfSquares = 0.0
        val defaultIdf = ln(totalDocuments + 2.0) + 1.0

        for ((term, count) in termCounts) {
            val tf = 1.0 + ln(count.toDouble())
            val idf = idfCache[term] ?: defaultIdf
            val tfidf = tf * idf
            rawMap[term] = tfidf
            sumOfSquares += tfidf * tfidf
        }

        val norm = sqrt(sumOfSquares)
        val normalized = if (norm > 0.0) {
            rawMap.mapValues { (_, v) -> v / norm }
        } else {
            emptyMap()
        }

        return DocumentVector(
            id = id,
            vector = normalized,
            magnitude = if (norm > 0.0) 1.0 else 0.0
        )
    }

    fun cosineSimilarity(vecA: DocumentVector, vecB: DocumentVector): Double {
        if (vecA.magnitude == 0.0 || vecB.magnitude == 0.0) return 0.0
        val (smaller, larger) = if (vecA.vector.size < vecB.vector.size) {
            vecA.vector to vecB.vector
        } else {
            vecB.vector to vecA.vector
        }
        var dot = 0.0
        for ((term, valA) in smaller) {
            val valB = larger[term]
            if (valB != null) dot += valA * valB
        }
        return dot.coerceIn(0.0, 1.0)
    }

    fun getMatchingTerms(vecA: DocumentVector, vecB: DocumentVector, topK: Int = 5): List<String> =
        vecA.vector.entries
            .mapNotNull { (term, valA) ->
                val valB = vecB.vector[term] ?: return@mapNotNull null
                term to (valA * valB)
            }
            .sortedByDescending { it.second }
            .take(topK)
            .map { it.first.replace('_', ' ') }

    fun getTopKeywords(vec: DocumentVector, topK: Int = 6): List<String> =
        vec.vector.entries
            .sortedByDescending { it.value }
            .take(topK)
            .map { it.key.replace('_', ' ') }

    companion object {
        val global = TfIdfVectorizer()
    }
}
