package com.example.ai

import com.example.model.ExtractedEntities
import com.example.model.ReportCategory
import com.example.model.UrgencyLevel
import kotlin.math.round

data class CategoryScore(
    val category: ReportCategory,
    val score: Double
)

data class ClassificationResult(
    val predictedCategory: ReportCategory,
    val confidence: Double,
    val allScores: List<CategoryScore>,
    val topScore: Double,
    val secondScore: Double,
    val scoreGap: Double,
    val disambiguationApplied: List<String>
)

/**
 * SCIP AI/ML Foundation - Supervised TF-IDF Classification & Domain Entity Extractor
 */
object Classifier {

    private data class CategoryProfile(
        val category: ReportCategory,
        val representativeTerms: List<String>,
        val weight: Double
    )

    private val CATEGORY_PROFILES = listOf(
        CategoryProfile(
            ReportCategory.WATER_DRAINAGE,
            listOf(
                "water", "drain", "drainage", "sewer", "sewage", "flooding", "flood",
                "overflow", "pipe", "leakage", "leak", "clogged", "blocked", "gutter",
                "culvert", "stormwater", "manhole", "stagnant", "puddle", "contamination"
            ),
            1.2
        ),
        CategoryProfile(
            ReportCategory.ROADS_TRAFFIC,
            listOf(
                "road", "traffic", "pothole", "signal", "light", "jam", "congestion",
                "asphalt", "divider", "sidewalk", "speed", "breaker", "vehicle", "accident",
                "pedestrian", "crossing", "lane", "intersection", "surface", "crater"
            ),
            1.0
        ),
        CategoryProfile(
            ReportCategory.PUBLIC_SANITATION,
            listOf(
                "garbage", "waste", "trash", "dump", "dumping", "bin", "litter",
                "smell", "odor", "stench", "debris", "sanitary", "cleanliness",
                "sweeping", "overflowing", "rotting", "plastic", "refuse", "spillage"
            ),
            1.3
        ),
        CategoryProfile(
            ReportCategory.POWER_LIGHTING,
            listOf(
                "power", "electricity", "wire", "cable", "transformer", "pole", "blackout",
                "outage", "streetlight", "lamp", "dark", "sparking", "hanging", "voltage",
                "meter", "grid", "current", "shock"
            ),
            1.1
        ),
        CategoryProfile(
            ReportCategory.PARKS_ENVIRONMENT,
            listOf(
                "tree", "branch", "fallen", "park", "grass", "bench", "playground",
                "garden", "pruning", "overgrown", "foliage", "greenery", "plant", "lake",
                "pond", "birds", "wildlife"
            ),
            0.9
        ),
        CategoryProfile(
            ReportCategory.STRUCTURAL_SAFETY,
            listOf(
                "building", "wall", "crack", "collapse", "ceiling", "bridge", "railing",
                "scaffolding", "pillar", "structure", "hazardous", "dilapidated", "unstable",
                "brick", "concrete", "foundation"
            ),
            1.2
        ),
        CategoryProfile(
            ReportCategory.PUBLIC_HEALTH,
            listOf(
                "mosquito", "breeding", "disease", "dengue", "malaria", "rodent", "rat",
                "infestation", "stray", "dog", "bite", "dead", "animal", "hygiene",
                "hazardous", "medical", "waste"
            ),
            1.0
        ),
        CategoryProfile(
            ReportCategory.NOISE_DISTURBANCE,
            listOf(
                "noise", "loudspeaker", "music", "sound", "decibel", "construction",
                "night", "disturbance", "generator", "honking", "nuisance", "industrial"
            ),
            0.8
        )
    )

    private val KNOWN_INFRASTRUCTURE = listOf(
        "drain", "drainage", "storm drain", "sewer", "manhole", "culvert", "pipe",
        "water pipe", "traffic light", "traffic signal", "sidewalk", "pavement", "footpath",
        "speed bump", "transformer", "electric pole", "streetlight", "power line", "wire",
        "cable", "transformer box", "garbage bin", "waste container", "bridge", "overpass",
        "flyover", "building wall", "compound wall", "railing", "water tanker", "pipeline",
        "substation", "live wire", "sparking wire"
    )

    private val KNOWN_LOCATIONS = listOf(
        "sector 4 market", "sector 4", "sector 7", "sector 12", "west boulevard",
        "north industrial park", "river road", "riverfront", "central plaza", "railway road",
        "station square", "green park avenue", "hospital road", "metro station",
        "commercial hub", "old city gate", "ring road junction", "school road",
        "civic center", "sub-city sector 9"
    )

    private val INFRASTRUCTURE_EXCLUSIONS = setOf("road", "street", "highway", "lane")

    private val HINDI_INFRASTRUCTURE_TERMS = mapOf(
        "नाली" to "drain",
        "नाला" to "drain",
        "गटर" to "gutter",
        "सीवर" to "sewer",
        "पुल" to "bridge",
        "सड़क" to "road",
        "फुटपाथ" to "footpath",
        "चौराहा" to "intersection",
        "बाजार" to "market"
    )

    private val HINDI_LOCATION_TERMS = mapOf(
        "गली" to "street",
        "मोहल्ला" to "neighborhood",
        "चौक" to "square",
        "पार्क" to "park",
        "स्कूल" to "school",
        "अस्पताल" to "hospital",
        "बाजार" to "market"
    )

    private val HINDI_HAZARD_TERMS = mapOf(
        "बाढ़" to "flooding",
        "दरार" to "crack",
        "ढहना" to "collapse",
        "जलभराव" to "waterlogging",
        "गंदगी" to "dirt",
        "कूड़ा" to "garbage",
        "कचरा" to "waste"
    )

    private val HAZARD_TERMS = listOf(
        "flooding", "deep water", "stalled vehicle", "open manhole", "live wire",
        "electric shock hazard", "sparking wire", "gas smell", "building collapse",
        "deep pothole", "severe accident risk", "falling tree", "structural crack",
        "uncontrolled sewage", "chemical smell", "toxic waste", "blocked emergency route"
    )

    private val TEMPORAL_PATTERNS = listOf(
        "today", "yesterday", "this morning", "last night", "since morning",
        "past 2 hours", "past 3 days", "continuous", "every monsoon", "heavy rain",
        "peak hours", "night time"
    )

    private val GARBAGE_REGEX = Regex("garbage|waste|trash|refuse|dump|bin|litter|spillage")
    private val ANIMAL_REGEX = Regex("stray|dog|rodent|rat|animal|carcass|infestation")
    private val DRAIN_REGEX = Regex("sewer|sewage|drain|drainage|clogged|blocked|culvert")
    private val HEALTH_REGEX = Regex("disease|dengue|malaria|outbreak|epidemic")

    fun classifyReport(
        text: String,
        declaredCategory: ReportCategory? = null
    ): ClassificationResult {
        val vectorizer = TfIdfVectorizer.global
        val docVec = vectorizer.transform(text)

        val scores = CATEGORY_PROFILES.map { profile ->
            val profileVec = vectorizer.transform(profile.representativeTerms.joinToString(" "))
            val rawSim = vectorizer.cosineSimilarity(docVec, profileVec)
            CategoryScore(profile.category, rawSim * profile.weight)
        }.sortedByDescending { it.score }

        val topScore = scores.first().score
        val secondScore = scores.getOrNull(1)?.score ?: 0.0
        val scoreGap = topScore - secondScore

        val disambiguationApplied = mutableListOf<String>()
        var top = scores.first()
        var confidenceAdj = 0.0
        val lower = text.lowercase()

        if (GARBAGE_REGEX.containsMatchIn(lower) && ANIMAL_REGEX.containsMatchIn(lower)) {
            scores.firstOrNull { it.category == ReportCategory.PUBLIC_SANITATION }?.let {
                top = it
                confidenceAdj += 0.05
                disambiguationApplied.add("Garbage/waste terms combined with animal terms indicate Public Sanitation, not Public Health.")
            }
        }

        if (DRAIN_REGEX.containsMatchIn(lower) && HEALTH_REGEX.containsMatchIn(lower)) {
            scores.firstOrNull { it.category == ReportCategory.WATER_DRAINAGE }?.let {
                top = it
                confidenceAdj += 0.03
                disambiguationApplied.add("Drainage/sewer terms combined with disease terms indicate Water & Drainage infrastructure issue.")
            }
        }

        if (declaredCategory != null) {
            val declaredMatch = scores.firstOrNull { it.category == declaredCategory }
            if (declaredMatch != null && declaredMatch.score > 0.15) {
                top = declaredMatch
                confidenceAdj += 0.10
                disambiguationApplied.add("Declared category '${declaredCategory.displayName}' retained with supporting signal.")
            }
        }

        val gapConfidence = (0.50 + scoreGap * 2.0).coerceIn(0.50, 0.90)
        val confidence = (gapConfidence + confidenceAdj).coerceIn(0.50, 0.96)

        return ClassificationResult(
            predictedCategory = top.category,
            confidence = round(confidence * 100.0) / 100.0,
            allScores = scores.map { it.copy(score = round(it.score * 1000.0) / 1000.0) },
            topScore = round(topScore * 1000.0) / 1000.0,
            secondScore = round(secondScore * 1000.0) / 1000.0,
            scoreGap = round(scoreGap * 1000.0) / 1000.0,
            disambiguationApplied = disambiguationApplied
        )
    }

    fun extractEntities(text: String): ExtractedEntities {
        val lower = text.lowercase()
            .replace(Regex("[\u200B\u200C\u200D\uFEFF]"), "")
            .replace(Regex("\\s+"), " ")
            .trim()

        val locations = linkedSetOf<String>()
        for (loc in KNOWN_LOCATIONS) {
            if (lower.contains(loc)) {
                locations.add(loc.split(" ").joinToString(" ") { part ->
                    part.replaceFirstChar { it.uppercase() }
                })
            }
        }
        for ((hiTerm, enTerm) in HINDI_LOCATION_TERMS) {
            if (text.contains(hiTerm) || lower.contains(enTerm)) {
                locations.add(enTerm)
            }
        }

        val infrastructure = linkedSetOf<String>()
        for (inf in KNOWN_INFRASTRUCTURE) {
            val infLower = inf.lowercase()
            if (lower.contains(infLower)) {
                if (infLower in INFRASTRUCTURE_EXCLUSIONS) {
                    val longerPhrases = listOf(
                        "$infLower light", "$infLower signal", "$infLower surface", "$infLower divider",
                        "$infLower junction", "$infLower block", "main $infLower", "$infLower side"
                    )
                    if (longerPhrases.none { lower.contains(it) }) continue
                }
                infrastructure.add(inf)
            }
        }
        for ((hiTerm, enTerm) in HINDI_INFRASTRUCTURE_TERMS) {
            if (text.contains(hiTerm)) infrastructure.add(enTerm)
        }

        val hazards = linkedSetOf<String>()
        for (haz in HAZARD_TERMS) {
            if (lower.contains(haz)) hazards.add(haz)
        }
        for ((hiTerm, enTerm) in HINDI_HAZARD_TERMS) {
            if (text.contains(hiTerm)) hazards.add(enTerm)
        }

        val temporal = linkedSetOf<String>()
        for (temp in TEMPORAL_PATTERNS) {
            if (lower.contains(temp)) temporal.add(temp)
        }

        return ExtractedEntities(
            locations = locations.toList(),
            infrastructure = infrastructure.toList(),
            hazards = hazards.toList(),
            temporal = temporal.toList()
        )
    }

    fun determineSeverity(text: String, urgencyDeclared: UrgencyLevel? = null): UrgencyLevel {
        val lower = text.lowercase()
        val criticalKeywords = listOf(
            "live wire", "collapse", "sparking", "gas leak", "gas smell",
            "major flood", "electrocution", "severe injury", "blocked ambulance"
        )
        val highKeywords = listOf(
            "flooded road", "submerged", "stalled vehicle", "open manhole",
            "burst pipe", "overflowing sewage", "heavy congestion", "fallen tree blocking"
        )
        val mediumKeywords = listOf(
            "pothole", "broken light", "garbage piled", "water logging", "slow traffic", "foul smell"
        )

        if (criticalKeywords.any { lower.contains(it) }) return UrgencyLevel.CRITICAL
        if (highKeywords.any { lower.contains(it) }) return UrgencyLevel.HIGH
        if (urgencyDeclared == UrgencyLevel.CRITICAL) return UrgencyLevel.CRITICAL
        if (urgencyDeclared == UrgencyLevel.HIGH) return UrgencyLevel.HIGH
        if (mediumKeywords.any { lower.contains(it) }) return UrgencyLevel.MEDIUM

        return urgencyDeclared ?: UrgencyLevel.LOW
    }
}
