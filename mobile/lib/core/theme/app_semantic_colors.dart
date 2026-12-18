import 'package:material_ui/material_ui.dart';

import 'app_colors.dart';

/// Semantic colors that are not part of the approved brand palette itself.
///
/// These values support components (borders, secondary text, links, bottom
/// navigation). Light-theme text and icon colors are darker than the muted
/// brand gray so they keep accessible contrast on white. Brand colors live
/// only in [AppColors].
@immutable
class AppSemanticColors extends ThemeExtension<AppSemanticColors> {
  const AppSemanticColors({
    required this.surfaceBorder,
    required this.divider,
    required this.cardBackground,
    required this.inputFill,
    required this.link,
    required this.focusBorder,
    required this.navBarBackground,
    required this.navSelected,
    required this.navUnselected,
    required this.chipBackground,
    required this.onChipBackground,
    required this.illustrationBackground,
  });

  /// Border of cards, inputs and outlined controls.
  final Color surfaceBorder;

  /// Thin lines between sections and list items.
  final Color divider;

  /// Background of reusable cards.
  final Color cardBackground;

  /// Fill color of text inputs and secondary filled controls.
  final Color inputFill;

  /// Accessible green for text links and text-only actions.
  final Color link;

  /// Border color for focused inputs.
  final Color focusBorder;

  /// Background of the bottom navigation bar.
  final Color navBarBackground;

  /// Color of the selected bottom navigation destination.
  final Color navSelected;

  /// Color of unselected bottom navigation destinations.
  final Color navUnselected;

  /// Background of small status pills such as "Public" or "Connections".
  final Color chipBackground;

  /// Text/icon color on status pills.
  final Color onChipBackground;

  /// Neutral panel behind illustrations or media placeholders.
  final Color illustrationBackground;

  /// Dark theme: black page, deep green cards, neon green accents.
  static const AppSemanticColors dark = AppSemanticColors(
    surfaceBorder: AppColors.darkSurface,
    divider: AppColors.darkSurface,
    cardBackground: AppColors.deepGreenBlack,
    inputFill: AppColors.darkSurface,
    link: AppColors.softNeonGreen,
    focusBorder: AppColors.neonGreen,
    navBarBackground: AppColors.black,
    navSelected: AppColors.neonGreen,
    navUnselected: AppColors.mutedGray,
    chipBackground: Color(0x1F39FF14),
    onChipBackground: AppColors.softNeonGreen,
    illustrationBackground: AppColors.deepGreenBlack,
  );

  /// Light theme: white page, white cards with a light border, bright green
  /// fills, darker green for links and selected navigation labels.
  static const AppSemanticColors light = AppSemanticColors(
    surfaceBorder: Color(0xFFDCE3DC),
    divider: Color(0xFFE2E8E2),
    cardBackground: AppColors.white,
    inputFill: AppColors.white,
    link: Color(0xFF067A3D),
    focusBorder: Color(0xFF067A3D),
    navBarBackground: AppColors.white,
    navSelected: Color(0xFF067A3D),
    navUnselected: Color(0xFF5B665B),
    chipBackground: Color(0x1F00E676),
    onChipBackground: Color(0xFF0A5E32),
    illustrationBackground: Color(0xFFF2F6F2),
  );

  @override
  AppSemanticColors copyWith({
    Color? surfaceBorder,
    Color? divider,
    Color? cardBackground,
    Color? inputFill,
    Color? link,
    Color? focusBorder,
    Color? navBarBackground,
    Color? navSelected,
    Color? navUnselected,
    Color? chipBackground,
    Color? onChipBackground,
    Color? illustrationBackground,
  }) {
    return AppSemanticColors(
      surfaceBorder: surfaceBorder ?? this.surfaceBorder,
      divider: divider ?? this.divider,
      cardBackground: cardBackground ?? this.cardBackground,
      inputFill: inputFill ?? this.inputFill,
      link: link ?? this.link,
      focusBorder: focusBorder ?? this.focusBorder,
      navBarBackground: navBarBackground ?? this.navBarBackground,
      navSelected: navSelected ?? this.navSelected,
      navUnselected: navUnselected ?? this.navUnselected,
      chipBackground: chipBackground ?? this.chipBackground,
      onChipBackground: onChipBackground ?? this.onChipBackground,
      illustrationBackground:
          illustrationBackground ?? this.illustrationBackground,
    );
  }

  @override
  AppSemanticColors lerp(ThemeExtension<AppSemanticColors>? other, double t) {
    if (other is! AppSemanticColors) {
      return this;
    }
    return AppSemanticColors(
      surfaceBorder: Color.lerp(surfaceBorder, other.surfaceBorder, t)!,
      divider: Color.lerp(divider, other.divider, t)!,
      cardBackground: Color.lerp(cardBackground, other.cardBackground, t)!,
      inputFill: Color.lerp(inputFill, other.inputFill, t)!,
      link: Color.lerp(link, other.link, t)!,
      focusBorder: Color.lerp(focusBorder, other.focusBorder, t)!,
      navBarBackground:
          Color.lerp(navBarBackground, other.navBarBackground, t)!,
      navSelected: Color.lerp(navSelected, other.navSelected, t)!,
      navUnselected: Color.lerp(navUnselected, other.navUnselected, t)!,
      chipBackground: Color.lerp(chipBackground, other.chipBackground, t)!,
      onChipBackground:
          Color.lerp(onChipBackground, other.onChipBackground, t)!,
      illustrationBackground:
          Color.lerp(illustrationBackground, other.illustrationBackground, t)!,
    );
  }
}

/// Short access to LEMONLINK semantic colors from any widget.
extension AppSemanticColorsX on BuildContext {
  AppSemanticColors get appColors =>
      Theme.of(this).extension<AppSemanticColors>() ?? AppSemanticColors.dark;
}
