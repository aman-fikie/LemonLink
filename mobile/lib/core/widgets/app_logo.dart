import 'package:material_ui/material_ui.dart';

import '../theme/app_colors.dart';

/// LEMONLINK brand mark: a bright green circle with a small black lemon and
/// leaf. Excluded from semantics because it always appears next to the
/// wordmark or is decorative.
class LemonMark extends StatelessWidget {
  const LemonMark({super.key, this.size = 26});

  final double size;

  @override
  Widget build(BuildContext context) {
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        decoration: const BoxDecoration(
          color: AppColors.brightGreen,
          shape: BoxShape.circle,
        ),
        child: const CustomPaint(painter: _LemonMarkPainter()),
      ),
    );
  }
}

class _LemonMarkPainter extends CustomPainter {
  const _LemonMarkPainter();

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = AppColors.black
      ..style = PaintingStyle.fill;

    final w = size.width;
    final h = size.height;

    // Lemon body.
    canvas.save();
    canvas.translate(w * 0.5, h * 0.52);
    canvas.rotate(-0.35);
    canvas.drawOval(
      Rect.fromCenter(center: Offset.zero, width: w * 0.44, height: w * 0.28),
      paint,
    );
    canvas.restore();

    // Leaf above the lemon.
    final leaf = Path()
      ..moveTo(w * 0.55, h * 0.40)
      ..quadraticBezierTo(w * 0.64, h * 0.24, w * 0.80, h * 0.28)
      ..quadraticBezierTo(w * 0.70, h * 0.42, w * 0.55, h * 0.40)
      ..close();
    canvas.drawPath(leaf, paint);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

/// Green mark plus the uppercase LEMONLINK wordmark.
class LemonWordmark extends StatelessWidget {
  const LemonWordmark({
    super.key,
    this.markSize = 24,
    this.fontSize = 15,
    this.color,
  });

  final double markSize;
  final double fontSize;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        LemonMark(size: markSize),
        SizedBox(width: markSize * 0.38),
        Text(
          'LEMONLINK',
          style: theme.textTheme.titleMedium?.copyWith(
            color: color ?? theme.colorScheme.onSurface,
            fontSize: fontSize,
            fontWeight: FontWeight.w800,
            letterSpacing: 1.2,
          ),
        ),
      ],
    );
  }
}
