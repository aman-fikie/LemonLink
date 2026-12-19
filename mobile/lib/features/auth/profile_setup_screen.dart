import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/localization/locale_provider.dart';
import '../../core/theme/app_semantic_colors.dart';
import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import 'application/auth_controller.dart';
import 'application/auth_models.dart';
import 'validation/auth_error_messages.dart';
import 'validation/auth_validators.dart';
import 'widgets/auth_top_bar.dart';

/// Initial profile setup after account creation.
///
/// Collects a display name, an optional bio, and the preferred language, then
/// saves them with PATCH /auth/me and opens the home screen.
class ProfileSetupScreen extends ConsumerStatefulWidget {
  const ProfileSetupScreen({super.key});

  @override
  ConsumerState<ProfileSetupScreen> createState() => _ProfileSetupScreenState();
}

class _ProfileSetupScreenState extends ConsumerState<ProfileSetupScreen> {
  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _displayNameController;
  final _bioController = TextEditingController();
  AutovalidateMode _autovalidateMode = AutovalidateMode.disabled;
  late String _localeCode;

  @override
  void initState() {
    super.initState();
    final authState = ref.read(authControllerProvider);
    _displayNameController = TextEditingController(
      text: authState.user?.displayName ?? '',
    );
    _localeCode = ref.read(localeProvider)?.languageCode == 'am' ? 'am' : 'en';
  }

  @override
  void dispose() {
    _displayNameController.dispose();
    _bioController.dispose();
    super.dispose();
  }

  String get _initials {
    final parts = _displayNameController.text
        .trim()
        .split(RegExp(r'\s+'))
        .where((part) => part.isNotEmpty)
        .toList();
    if (parts.isEmpty) {
      return '?';
    }
    final first = parts.first.characters.first;
    final second = parts.length > 1 ? parts[1].characters.first : '';
    return '$first$second'.toUpperCase();
  }

  Future<void> _submit() async {
    final l10n = AppLocalizations.of(context);
    FocusScope.of(context).unfocus();
    setState(() => _autovalidateMode = AutovalidateMode.onUserInteraction);
    if (!(_formKey.currentState?.validate() ?? false)) {
      return;
    }

    final success =
        await ref.read(authControllerProvider.notifier).completeProfile(
              displayName: _displayNameController.text,
              bio: _bioController.text,
              localeCode: _localeCode,
            );
    if (!success || !mounted) {
      return;
    }
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(l10n.profileSetupSuccess)));
    context.go('/home');
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final colors = context.appColors;
    final authState = ref.watch(authControllerProvider);
    final showError =
        authState.status == AuthActionStatus.error && authState.error != null;

    return AppScaffold(
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const AuthTopBar(showBack: false),
          const SizedBox(height: 24),
          Center(
            child: Container(
              width: 88,
              height: 88,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: colors.chipBackground,
                shape: BoxShape.circle,
                border: Border.all(color: colors.focusBorder, width: 1.5),
              ),
              child: Text(
                _initials,
                style: theme.textTheme.headlineMedium?.copyWith(
                  color: colors.onChipBackground,
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
          ),
          const SizedBox(height: 18),
          AppHeadline(
            title: l10n.profileSetupTitle,
            subtitle: l10n.profileSetupSubtitle,
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 22),
          AppCard(
            child: Form(
              key: _formKey,
              autovalidateMode: _autovalidateMode,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  AppTextField(
                    controller: _displayNameController,
                    label: l10n.displayNameLabel,
                    hintText: l10n.displayNameHint,
                    prefixIcon: Icons.badge_outlined,
                    textCapitalization: TextCapitalization.words,
                    textInputAction: TextInputAction.next,
                    onChanged: (_) => setState(() {}),
                    validator: (value) =>
                        AuthValidators.displayName(value, l10n),
                  ),
                  const SizedBox(height: 16),
                  AppTextField(
                    controller: _bioController,
                    label: l10n.bioLabel,
                    hintText: l10n.bioHint,
                    maxLines: 3,
                    minLines: 2,
                    maxLength: 160,
                    textCapitalization: TextCapitalization.sentences,
                    validator: (value) => AuthValidators.bio(value, l10n),
                  ),
                  const SizedBox(height: 8),
                  Text(
                    l10n.languagePreferenceLabel,
                    style: theme.textTheme.labelMedium?.copyWith(
                      color: scheme.onSurface,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 10,
                    runSpacing: 8,
                    children: [
                      ChoiceChip(
                        label: Text(l10n.languageEnglish),
                        selected: _localeCode == 'en',
                        onSelected: (_) {
                          setState(() => _localeCode = 'en');
                          ref.read(localeProvider.notifier).state =
                              const Locale('en');
                        },
                      ),
                      ChoiceChip(
                        label: Text(l10n.languageAmharic),
                        selected: _localeCode == 'am',
                        onSelected: (_) {
                          setState(() => _localeCode = 'am');
                          ref.read(localeProvider.notifier).state =
                              const Locale('am');
                        },
                      ),
                    ],
                  ),
                  if (showError) ...[
                    const SizedBox(height: 14),
                    AppMessageBanner(
                      message: authErrorMessage(l10n, authState.error),
                    ),
                  ],
                  const SizedBox(height: 18),
                  AppButton(
                    label: l10n.completeSetupButton,
                    trailingIcon: Icons.arrow_forward_rounded,
                    isLoading: authState.isLoading,
                    onPressed: _submit,
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
