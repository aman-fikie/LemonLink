import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lemonlink/core/theme/app_colors.dart';
import 'package:lemonlink/core/theme/app_semantic_colors.dart';
import 'package:lemonlink/core/theme/app_theme.dart';
import 'package:lemonlink/core/theme/app_typography.dart';

double _contrastRatio(Color a, Color b) {
  final double l1 = a.computeLuminance();
  final double l2 = b.computeLuminance();
  final double lighter = l1 > l2 ? l1 : l2;
  final double darker = l1 > l2 ? l2 : l1;
  return (lighter + 0.05) / (darker + 0.05);
}

void main() {
  test('brand colors match the approved design system', () {
    expect(AppColors.neonGreen, const Color(0xFF39FF14));
    expect(AppColors.black, const Color(0xFF000000));
    expect(AppColors.deepGreenBlack, const Color(0xFF101510));
    expect(AppColors.white, const Color(0xFFFFFFFF));
    expect(AppColors.brightGreen, const Color(0xFF00E676));
    expect(AppColors.softNeonGreen, const Color(0xFF8BFF8B));
    expect(AppColors.darkSurface, const Color(0xFF202820));
    expect(AppColors.mutedGray, const Color(0xFFA0AAA0));
  });

  test('dark theme is the primary direction', () {
    expect(AppTheme.dark.brightness, Brightness.dark);
    expect(AppTheme.dark.scaffoldBackgroundColor, AppColors.black);
    expect(AppTheme.dark.colorScheme.primary, AppColors.neonGreen);
    expect(AppTheme.dark.colorScheme.onPrimary, AppColors.black);
    expect(
        AppTheme.dark.extension<AppSemanticColors>(), AppSemanticColors.dark);
  });

  test('light theme mirrors the approved light screens', () {
    expect(AppTheme.light.brightness, Brightness.light);
    expect(AppTheme.light.scaffoldBackgroundColor, AppColors.white);
    expect(AppTheme.light.colorScheme.primary, AppColors.brightGreen);
    expect(AppTheme.light.colorScheme.onPrimary, AppColors.black);
    expect(
        AppTheme.light.extension<AppSemanticColors>(), AppSemanticColors.light);
  });

  test('typography includes the Amharic fallback font', () {
    for (final theme in [AppTheme.dark, AppTheme.light]) {
      final textTheme = theme.textTheme;
      expect(
        textTheme.bodyLarge?.fontFamilyFallback,
        contains('NotoSansEthiopic'),
      );
      expect(
        textTheme.headlineMedium?.fontFamilyFallback,
        contains('NotoSansEthiopic'),
      );
      expect(textTheme.labelLarge?.fontFamilyFallback,
          AppTypography.fontFamilyFallback);
      expect(textTheme.bodyLarge?.height, AppTypography.amharicLineHeight);
      expect(textTheme.headlineMedium?.fontWeight, FontWeight.w800);
    }
  });

  test('key text colors keep accessible contrast in both themes', () {
    const dark = AppSemanticColors.dark;
    final light = AppSemanticColors.light;
    final lightChip = Color.alphaBlend(
      light.chipBackground,
      AppColors.white,
    );

    final pairs = <String, (Color, Color)>{
      'dark body text on page': (AppColors.white, AppColors.black),
      'dark secondary text on card': (
        AppColors.mutedGray,
        AppColors.deepGreenBlack
      ),
      'dark primary button': (AppColors.black, AppColors.neonGreen),
      'dark link on card': (dark.link, AppColors.deepGreenBlack),
      'dark navigation unselected': (dark.navUnselected, dark.navBarBackground),
      'dark status pill': (dark.onChipBackground, AppColors.darkSurface),
      'light body text on page': (AppColors.black, AppColors.white),
      'light secondary text on page': (
        AppTheme.light.colorScheme.onSurfaceVariant,
        AppColors.white,
      ),
      'light primary button': (AppColors.black, AppColors.brightGreen),
      'light link on page': (light.link, AppColors.white),
      'light navigation selected': (light.navSelected, light.navBarBackground),
      'light navigation unselected': (
        light.navUnselected,
        light.navBarBackground,
      ),
      'light status pill': (light.onChipBackground, lightChip),
    };

    pairs.forEach((name, pair) {
      expect(
        _contrastRatio(pair.$1, pair.$2),
        greaterThanOrEqualTo(4.5),
        reason: '$name must meet WCAG AA text contrast',
      );
    });
  });
}
