package com.example.ai

/**
 * SCIP AI/ML Foundation - Text Preprocessing Module
 * Implements tokenization, lowercasing, stopword removal, suffix stemming, and n-grams.
 */
object Preprocessor {
    private val ENGLISH_STOPWORDS = setOf(
        "a", "about", "above", "after", "again", "against", "all", "am", "an", "and",
        "any", "are", "aren't", "as", "at", "be", "because", "been", "before", "being",
        "below", "between", "both", "but", "by", "can", "can't", "cannot", "could",
        "couldn't", "did", "didn't", "do", "does", "doesn't", "doing", "don't",
        "down", "during", "each", "few", "for", "from", "further", "had", "hadn't",
        "has", "hasn't", "have", "haven't", "having", "he", "he'd", "he'll", "he's",
        "her", "here", "here's", "hers", "herself", "him", "himself", "his", "how",
        "how's", "i", "i'd", "i'll", "i'm", "i've", "if", "in", "into", "is",
        "isn't", "it", "it's", "its", "itself", "let's", "me", "more", "most",
        "mustn't", "my", "myself", "no", "nor", "not", "of", "off", "on", "once",
        "only", "or", "other", "ought", "our", "ours", "ourselves", "out", "over",
        "own", "same", "shan't", "she", "she'd", "she'll", "she's", "should",
        "shouldn't", "so", "some", "such", "than", "that", "that's", "the", "their",
        "theirs", "them", "themselves", "then", "there", "there's", "these", "they",
        "they'd", "they'll", "they're", "they've", "this", "those", "through",
        "to", "too", "under", "until", "up", "very", "was", "wasn't", "we", "we'd",
        "we'll", "we're", "we've", "were", "weren't", "what", "what's", "when",
        "when's", "where", "where's", "which", "while", "who", "who's", "whom",
        "why", "why's", "with", "won't", "would", "wouldn't", "you", "you'd",
        "you'll", "you're", "you've", "your", "yours", "yourself", "yourselves",
        "please", "help", "sir", "madam", "complaint", "dear", "thanks", "urgent"
    )

    private val NON_WORD_REGEX = Regex("[^\\p{L}\\p{N}_\\s-]")
    private val MULTI_SPACE_REGEX = Regex("\\s+")

    fun cleanText(text: String): String {
        if (text.isBlank()) return ""
        return NON_WORD_REGEX.replace(text.lowercase(), " ")
            .replace(MULTI_SPACE_REGEX, " ")
            .trim()
    }

    fun tokenize(text: String): List<String> {
        val cleaned = cleanText(text)
        if (cleaned.isEmpty()) return emptyList()
        return cleaned.split(MULTI_SPACE_REGEX).filter { it.length > 1 }
    }

    fun stem(word: String): String {
        if (word.length <= 3) return word
        var w = word.lowercase()

        when {
            w.endsWith("sses") -> w = w.dropLast(2)
            w.endsWith("ies") -> w = w.dropLast(3) + "y"
            w.endsWith("ss") -> {}
            w.endsWith("s") && !w.endsWith("us") && !w.endsWith("is") -> w = w.dropLast(1)
        }

        when {
            w.endsWith("eed") -> if (w.length > 4) w = w.dropLast(1)
            w.endsWith("ed") -> if (w.length > 4) w = w.dropLast(2)
            w.endsWith("ing") -> if (w.length > 5) w = w.dropLast(3)
        }

        when {
            w.endsWith("ation") -> w = w.dropLast(5) + "ate"
            w.endsWith("tion") -> w = w.dropLast(4) + "t"
            w.endsWith("ment") -> w = w.dropLast(4)
            w.endsWith("ance") || w.endsWith("ence") -> w = w.dropLast(4)
            w.endsWith("able") || w.endsWith("ible") -> w = w.dropLast(4)
        }

        return w
    }

    fun preprocessText(text: String): List<String> =
        tokenize(text).filterNot { it in ENGLISH_STOPWORDS }.map { stem(it) }

    fun generateNGrams(tokens: List<String>, n: Int = 2): List<String> {
        if (tokens.size < n) return emptyList()
        val result = ArrayList<String>(tokens.size - n + 1)
        for (i in 0..(tokens.size - n)) {
            result.add(tokens.subList(i, i + n).joinToString("_"))
        }
        return result
    }

    fun extractBagOfTerms(text: String): List<String> {
        val processed = preprocessText(text)
        val bigrams = generateNGrams(processed, 2)
        return processed + bigrams
    }
}
