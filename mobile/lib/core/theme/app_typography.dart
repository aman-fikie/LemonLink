import 'package:material_ui/material_ui.dart';

/// LEMONLINK typography.
///
/// The text theme uses the platform font for Latin text and the bundled
/// Noto Sans Ethiopic font as the first fallback. Amharic glyphs therefore
/// render from the asset font, while English text keeps the native look.
/// The extra fallback names cover systems with another Ethiopic font.
abstract final class AppTypography {
  /// Fallback chain for Amharic (Ethiopic script) glyphs.
  static const List<String> fontFamilyFallback = <String>[
    'NotoSansEthiopic',
    'Noto Sans Ethiopic',
    'Nyala',
    'Abyssinica SIL',
    'Kefa',
  ];

  /// Line height for Ethiopic script. Amharic needs more vertical room than
  /// Latin text at the same font size.
  static const double amharicLineHeight = 1.5;

  static TextTheme textTheme({
    required Color onSurface,
    required Color onSurfaceVariant,
  }) {
    return TextTheme(
      displayLarge: _style(
        size: 40,
        weight: FontWeight.w800,
        color: onSurface,
        height: 1.12,
        letterSpacing: -0.5,
      ),
      displayMedium: _style(
        size: 34,
        weight: FontWeight.w800,
        color: onSurface,
        height: 1.15,
        letterSpacing: -0.3,
      ),
      displaySmall: _style(
        size: 30,
        weight: FontWeight.w800,
        color: onSurface,
        height: 1.2,
      ),
      headlineLarge: _style(
        size: 28,
        weight: FontWeight.w800,
        color: onSurface,
        height: 1.2,
      ),
      headlineMedium: _style(
        size: 24,
        weight: FontWeight.w800,
        color: onSurface,
        height: 1.25,
      ),
      headlineSmall: _style(
        size: 22,
        weight: FontWeight.w800,
        color: onSurface,
        height: 1.3,
      ),
      titleLarge: _style(
        size: 20,
        weight: FontWeight.w800,
        color: onSurface,
        height: 1.3,
      ),
      titleMedium: _style(
        size: 16,
        weight: FontWeight.w700,
        color: onSurface,
        height: 1.35,
      ),
      titleSmall: _style(
        size: 14,
        weight: FontWeight.w700,
        color: onSurface,
        height: 1.35,
      ),
      bodyLarge: _style(
        size: 16,
        weight: FontWeight.w400,
        color: onSurface,
        height: amharicLineHeight,
      ),
      bodyMedium: _style(
        size: 14,
        weight: FontWeight.w400,
        color: onSurface,
        height: amharicLineHeight,
      ),
      bodySmall: _style(
        size: 12,
        weight: FontWeight.w400,
        color: onSurfaceVariant,
        height: 1.45,
      ),
      labelLarge: _style(
        size: 15,
        weight: FontWeight.w700,
        color: onSurface,
        height: 1.25,
      ),
      labelMedium: _style(
        size: 13,
        weight: FontWeight.w600,
        color: onSurface,
        height: 1.3,
      ),
      labelSmall: _style(
        size: 11,
        weight: FontWeight.w700,
        color: onSurfaceVariant,
        height: 1.3,
        letterSpacing: 0.6,
      ),
    );
  }

  static TextStyle _style({
    required double size,
    required FontWeight weight,
    required Color color,
    double? height,
    double? letterSpacing,
  }) {
    return TextStyle(
      fontFamilyFallback: fontFamilyFallback,
      fontSize: size,
      fontWeight: weight,
      color: color,
      height: height ?? 1.35,
      letterSpacing: letterSpacing ?? 0,
    );
  }
}
