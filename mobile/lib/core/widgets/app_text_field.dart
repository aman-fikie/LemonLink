import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../../l10n/generated/app_localizations.dart';
import '../theme/app_semantic_colors.dart';

/// Reusable LEMONLINK text field.
///
/// Mirrors the Stitch form fields: a bold label above a filled, rounded input.
/// It supports form validation, helper text, prefix/suffix icons, multiline
/// input, and a password mode with a visibility toggle.
class AppTextField extends StatefulWidget {
  const AppTextField({
    super.key,
    this.controller,
    this.label,
    this.hintText,
    this.helperText,
    this.prefixIcon,
    this.suffixIcon,
    this.isPassword = false,
    this.keyboardType,
    this.textInputAction,
    this.textCapitalization = TextCapitalization.none,
    this.autofillHints,
    this.validator,
    this.onChanged,
    this.onFieldSubmitted,
    this.enabled = true,
    this.readOnly = false,
    this.maxLines = 1,
    this.minLines,
    this.maxLength,
    this.focusNode,
    this.autovalidateMode,
    this.inputFormatters,
    this.onTap,
    this.labelTrailing,
    this.textAlign,
  });

  final TextEditingController? controller;

  /// Bold label shown above the field.
  final String? label;

  /// Optional widget on the right of the label row, for example a
  /// "Forgot password?" action.
  final Widget? labelTrailing;

  /// Placeholder text inside the field.
  final String? hintText;

  /// Small supporting text below the field.
  final String? helperText;

  final IconData? prefixIcon;
  final IconData? suffixIcon;

  /// When true, hides input and adds a visibility toggle.
  final bool isPassword;

  final TextInputType? keyboardType;
  final TextInputAction? textInputAction;
  final TextCapitalization textCapitalization;
  final Iterable<String>? autofillHints;
  final FormFieldValidator<String>? validator;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onFieldSubmitted;
  final bool enabled;
  final bool readOnly;
  final int maxLines;
  final int? minLines;
  final int? maxLength;
  final FocusNode? focusNode;
  final AutovalidateMode? autovalidateMode;
  final List<TextInputFormatter>? inputFormatters;
  final VoidCallback? onTap;

  /// Alignment of the input text, for example center for a 6-digit code.
  final TextAlign? textAlign;

  @override
  State<AppTextField> createState() => _AppTextFieldState();
}

class _AppTextFieldState extends State<AppTextField> {
  late bool _obscured = widget.isPassword;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final l10n = AppLocalizations.of(context);

    Widget? suffixWidget;
    if (widget.isPassword) {
      suffixWidget = IconButton(
        onPressed: () => setState(() => _obscured = !_obscured),
        tooltip: _obscured ? l10n.showPassword : l10n.hidePassword,
        icon: Icon(
          _obscured ? Icons.visibility_outlined : Icons.visibility_off_outlined,
          size: 20,
        ),
      );
    } else if (widget.suffixIcon != null) {
      suffixWidget = Icon(widget.suffixIcon, size: 20);
    }

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (widget.label != null) ...[
          Row(
            children: [
              Expanded(
                child: Text(
                  widget.label!,
                  style: theme.textTheme.labelMedium?.copyWith(
                    color: scheme.onSurface,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              if (widget.labelTrailing != null) widget.labelTrailing!,
            ],
          ),
          const SizedBox(height: 8),
        ],
        TextFormField(
          controller: widget.controller,
          focusNode: widget.focusNode,
          enabled: widget.enabled,
          readOnly: widget.readOnly,
          keyboardType: widget.keyboardType,
          textInputAction: widget.textInputAction,
          textCapitalization: widget.textCapitalization,
          autofillHints: widget.autofillHints,
          validator: widget.validator,
          onChanged: widget.onChanged,
          onFieldSubmitted: widget.onFieldSubmitted,
          obscureText: widget.isPassword && _obscured,
          enableSuggestions: !widget.isPassword,
          autocorrect: !widget.isPassword,
          maxLines: widget.isPassword ? 1 : widget.maxLines,
          minLines: widget.isPassword ? null : widget.minLines,
          maxLength: widget.maxLength,
          autovalidateMode: widget.autovalidateMode,
          inputFormatters: widget.inputFormatters,
          onTap: widget.onTap,
          textAlign: widget.textAlign ?? TextAlign.start,
          style: theme.textTheme.bodyLarge,
          decoration: InputDecoration(
            hintText: widget.hintText,
            helperText: widget.helperText,
            prefixIcon: widget.prefixIcon == null
                ? null
                : Icon(widget.prefixIcon, size: 20),
            suffixIcon: suffixWidget,
            prefixIconColor: scheme.onSurfaceVariant,
            suffixIconColor: scheme.onSurfaceVariant,
          ),
        ),
      ],
    );
  }
}

/// Small colored pill used above headings or inside cards (for example
/// "Public", "Connections", or "New").
///
/// It is intentionally not a button; wrap it in an [InkWell] when a pill must
/// be tappable.
class AppStatusPill extends StatelessWidget {
  const AppStatusPill({
    super.key,
    required this.label,
    this.icon,
    this.backgroundColor,
    this.foregroundColor,
  });

  final String label;
  final IconData? icon;
  final Color? backgroundColor;
  final Color? foregroundColor;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colors = context.appColors;
    final foreground = foregroundColor ?? colors.onChipBackground;

    return DecoratedBox(
      decoration: BoxDecoration(
        color: backgroundColor ?? colors.chipBackground,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (icon != null) ...[
              Icon(icon, size: 12, color: foreground),
              const SizedBox(width: 4),
            ],
            Text(
              label,
              style: theme.textTheme.labelSmall?.copyWith(
                color: foreground,
                fontWeight: FontWeight.w700,
                letterSpacing: 0.2,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
