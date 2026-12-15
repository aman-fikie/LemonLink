import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lemonlink/core/theme/app_colors.dart';
import 'package:lemonlink/core/theme/app_theme.dart';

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
  });

  test('light theme is provided', () {
    expect(AppTheme.light.brightness, Brightness.light);
    expect(AppTheme.light.scaffoldBackgroundColor, AppColors.white);
  });
}
