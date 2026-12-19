import 'package:material_ui/material_ui.dart';

import 'app_colors.dart';
import 'app_semantic_colors.dart';
import 'app_typography.dart';

/// LEMONLINK light and dark themes.
///
/// Dark mode is the primary direction: pure black page, deep green surfaces,
/// neon green primary actions. The light theme mirrors the approved Stitch
/// light screens: white page, white cards with a light border, bright green
/// pill buttons with black text, and darker green for links and selected
/// navigation labels (accessible contrast on white).
abstract final class AppTheme {
  static final ThemeData dark = _buildDark();
  static final ThemeData light = _buildLight();

  static ThemeData _buildDark() {
    const colorScheme = ColorScheme.dark(
      primary: AppColors.neonGreen,
      onPrimary: AppColors.black,
      secondary: AppColors.softNeonGreen,
      onSecondary: AppColors.black,
      tertiary: AppColors.brightGreen,
      onTertiary: AppColors.black,
      error: Color(0xFFFF6B6B),
      onError: AppColors.black,
      surface: AppColors.deepGreenBlack,
      onSurface: AppColors.white,
      onSurfaceVariant: AppColors.mutedGray,
      surfaceContainerLowest: AppColors.black,
      surfaceContainerLow: AppColors.deepGreenBlack,
      surfaceContainer: AppColors.deepGreenBlack,
      surfaceContainerHigh: AppColors.darkSurface,
      surfaceContainerHighest: AppColors.darkSurface,
      outline: AppColors.darkSurface,
      outlineVariant: AppColors.darkSurface,
      inverseSurface: AppColors.white,
      onInverseSurface: AppColors.black,
      inversePrimary: AppColors.brightGreen,
    );

    return _build(
      brightness: Brightness.dark,
      colorScheme: colorScheme,
      semantic: AppSemanticColors.dark,
      scaffoldBackgroundColor: AppColors.black,
    );
  }

  static ThemeData _buildLight() {
    const colorScheme = ColorScheme.light(
      primary: AppColors.brightGreen,
      onPrimary: AppColors.black,
      secondary: AppColors.deepGreenBlack,
      onSecondary: AppColors.white,
      tertiary: AppColors.neonGreen,
      onTertiary: AppColors.black,
      error: Color(0xFFB3261E),
      onError: AppColors.white,
      surface: AppColors.white,
      onSurface: AppColors.black,
      onSurfaceVariant: Color(0xFF5B665B),
      surfaceContainerLowest: AppColors.white,
      surfaceContainerLow: Color(0xFFF5F8F5),
      surfaceContainer: Color(0xFFF2F6F2),
      surfaceContainerHigh: Color(0xFFEDF2ED),
      surfaceContainerHighest: Color(0xFFE6ECE6),
      outline: AppColors.mutedGray,
      outlineVariant: Color(0xFFDCE3DC),
      inverseSurface: AppColors.deepGreenBlack,
      onInverseSurface: AppColors.white,
      inversePrimary: AppColors.neonGreen,
    );

    return _build(
      brightness: Brightness.light,
      colorScheme: colorScheme,
      semantic: AppSemanticColors.light,
      scaffoldBackgroundColor: AppColors.white,
    );
  }

  static ThemeData _build({
    required Brightness brightness,
    required ColorScheme colorScheme,
    required AppSemanticColors semantic,
    required Color scaffoldBackgroundColor,
  }) {
    final textTheme = AppTypography.textTheme(
      onSurface: colorScheme.onSurface,
      onSurfaceVariant: colorScheme.onSurfaceVariant,
    );

    final base = ThemeData(
      useMaterial3: true,
      brightness: brightness,
      colorScheme: colorScheme,
      scaffoldBackgroundColor: scaffoldBackgroundColor,
      textTheme: textTheme,
      extensions: <ThemeExtension<dynamic>>[semantic],
    );

    final filledButtonStyle = FilledButton.styleFrom(
      backgroundColor: colorScheme.primary,
      foregroundColor: colorScheme.onPrimary,
      disabledBackgroundColor: colorScheme.primary.withValues(alpha: 0.38),
      disabledForegroundColor: colorScheme.onPrimary.withValues(alpha: 0.6),
      minimumSize: const Size(0, 52),
      padding: const EdgeInsets.symmetric(horizontal: 24),
      shape: const StadiumBorder(),
      textStyle: textTheme.labelLarge,
    ).copyWith(
      elevation: const WidgetStatePropertyAll<double>(0),
    );

    final outlinedButtonStyle = OutlinedButton.styleFrom(
      backgroundColor: semantic.inputFill,
      foregroundColor: colorScheme.onSurface,
      disabledForegroundColor: colorScheme.onSurface.withValues(alpha: 0.45),
      minimumSize: const Size(0, 52),
      padding: const EdgeInsets.symmetric(horizontal: 24),
      side: BorderSide(color: semantic.surfaceBorder),
      shape: const StadiumBorder(),
      textStyle: textTheme.labelLarge,
    ).copyWith(
      elevation: const WidgetStatePropertyAll<double>(0),
    );

    final textButtonStyle = TextButton.styleFrom(
      foregroundColor: semantic.link,
      disabledForegroundColor: colorScheme.onSurface.withValues(alpha: 0.4),
      minimumSize: const Size(48, 48),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      textStyle: textTheme.labelLarge,
    );

    return base.copyWith(
      pageTransitionsTheme: const PageTransitionsTheme(
        builders: {
          TargetPlatform.android: FadeForwardsPageTransitionsBuilder(),
          TargetPlatform.fuchsia: FadeForwardsPageTransitionsBuilder(),
          TargetPlatform.linux: FadeForwardsPageTransitionsBuilder(),
          TargetPlatform.windows: FadeForwardsPageTransitionsBuilder(),
        },
      ),
      appBarTheme: AppBarThemeData(
        backgroundColor: scaffoldBackgroundColor,
        foregroundColor: colorScheme.onSurface,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        scrolledUnderElevation: 0,
        centerTitle: false,
        titleTextStyle: textTheme.titleMedium?.copyWith(
          fontWeight: FontWeight.w800,
          letterSpacing: 1.2,
        ),
        iconTheme: IconThemeData(color: colorScheme.onSurface),
        actionsIconTheme: IconThemeData(color: colorScheme.onSurface),
      ),
      filledButtonTheme: FilledButtonThemeData(style: filledButtonStyle),
      outlinedButtonTheme: OutlinedButtonThemeData(style: outlinedButtonStyle),
      textButtonTheme: TextButtonThemeData(style: textButtonStyle),
      iconButtonTheme: IconButtonThemeData(
        style: IconButton.styleFrom(
          foregroundColor: colorScheme.onSurface,
          minimumSize: const Size(48, 48),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: semantic.inputFill,
        contentPadding: const EdgeInsets.symmetric(
          horizontal: 16,
          vertical: 16,
        ),
        hintStyle: textTheme.bodyMedium?.copyWith(
          color: colorScheme.onSurfaceVariant,
        ),
        helperStyle: textTheme.bodySmall?.copyWith(
          color: colorScheme.onSurfaceVariant,
        ),
        errorStyle: textTheme.bodySmall?.copyWith(color: colorScheme.error),
        prefixIconColor: colorScheme.onSurfaceVariant,
        suffixIconColor: colorScheme.onSurfaceVariant,
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: semantic.surfaceBorder),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: semantic.surfaceBorder),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: semantic.focusBorder, width: 1.6),
        ),
        errorBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: colorScheme.error),
        ),
        focusedErrorBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: colorScheme.error, width: 1.6),
        ),
        disabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: semantic.divider),
        ),
      ),
      cardTheme: CardThemeData(
        color: semantic.cardBackground,
        surfaceTintColor: Colors.transparent,
        shadowColor: Colors.transparent,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: BorderSide(color: semantic.surfaceBorder),
        ),
      ),
      dividerTheme: DividerThemeData(
        color: semantic.divider,
        thickness: 1,
        space: 1,
      ),
      iconTheme: IconThemeData(color: colorScheme.onSurface, size: 22),
      snackBarTheme: SnackBarThemeData(
        backgroundColor: colorScheme.inverseSurface,
        contentTextStyle: textTheme.bodyMedium?.copyWith(
          color: colorScheme.onInverseSurface,
        ),
        behavior: SnackBarBehavior.floating,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
        ),
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: semantic.cardBackground,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
      ),
      tooltipTheme: TooltipThemeData(
        decoration: BoxDecoration(
          color: colorScheme.inverseSurface,
          borderRadius: BorderRadius.circular(8),
        ),
        textStyle: textTheme.bodySmall?.copyWith(
          color: colorScheme.onInverseSurface,
        ),
      ),
    );
  }
}
