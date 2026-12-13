package com.example.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

private val ScipLightColorScheme = lightColorScheme(
    primary = ScipColors.PrimaryNavy,
    onPrimary = Color.White,
    primaryContainer = ScipColors.LightBlueTint,
    onPrimaryContainer = ScipColors.PrimaryNavy,
    secondary = ScipColors.SecondaryBlue,
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFE0EDF7),
    onSecondaryContainer = ScipColors.PrimaryNavyDark,
    tertiary = ScipColors.CivicGreen,
    onTertiary = Color.White,
    tertiaryContainer = ScipColors.CivicGreenTint,
    onTertiaryContainer = ScipColors.CivicGreen,
    background = ScipColors.PageBackground,
    onBackground = ScipColors.BodyText,
    surface = ScipColors.SurfaceCard,
    onSurface = ScipColors.BodyText,
    surfaceVariant = Color(0xFFEEF2F6),
    onSurfaceVariant = ScipColors.MutedText,
    outline = ScipColors.BorderSlate,
    error = ScipColors.CriticalCrimson,
    onError = Color.White,
    errorContainer = ScipColors.CriticalTint,
    onErrorContainer = ScipColors.CriticalCrimson
)

private val ScipHighContrastColorScheme = darkColorScheme(
    primary = ScipColors.HighContrastPrimary,
    onPrimary = Color(0xFF061524),
    primaryContainer = Color(0xFF1E3A5F),
    onPrimaryContainer = ScipColors.HighContrastOnSurface,
    secondary = ScipColors.HighContrastAccent,
    onSecondary = Color(0xFF1A1200),
    secondaryContainer = Color(0xFF332600),
    onSecondaryContainer = ScipColors.HighContrastAccent,
    tertiary = Color(0xFF4ADE80),
    onTertiary = Color(0xFF052E16),
    background = ScipColors.HighContrastBg,
    onBackground = ScipColors.HighContrastOnSurface,
    surface = ScipColors.HighContrastSurface,
    onSurface = ScipColors.HighContrastOnSurface,
    surfaceVariant = Color(0xFF212D3B),
    onSurfaceVariant = Color(0xFFCBD5E1),
    outline = Color(0xFF64748B),
    error = Color(0xFFF87171),
    onError = Color(0xFF450A0A),
    errorContainer = Color(0xFF7F1D1D),
    onErrorContainer = Color(0xFFFEE2E2)
)

private val ScipShapes = Shapes(
    small = RoundedCornerShape(8.dp),
    medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(16.dp)
)

@Composable
fun ScipTheme(
    highContrast: Boolean = false,
    fontScale: Float = 1.0f,
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = if (highContrast) ScipHighContrastColorScheme else ScipLightColorScheme,
        typography = scipTypography(fontScale),
        shapes = ScipShapes,
        content = content
    )
}
