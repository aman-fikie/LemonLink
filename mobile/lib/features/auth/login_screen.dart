import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme/app_semantic_colors.dart';
import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import 'application/auth_controller.dart';
import 'application/auth_models.dart';
import 'validation/auth_error_messages.dart';
import 'validation/auth_validators.dart';
import 'widgets/auth_top_bar.dart';

/// Login screen from the Stitch design.
///
/// Signs in through the LEMONLINK API with username, email, or phone and
/// password. Shows loading, success, and localized error states.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _identifierController = TextEditingController();
  final _passwordController = TextEditingController();
  AutovalidateMode _autovalidateMode = AutovalidateMode.disabled;

  @override
  void dispose() {
    _identifierController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final l10n = AppLocalizations.of(context);
    FocusScope.of(context).unfocus();
    setState(() => _autovalidateMode = AutovalidateMode.onUserInteraction);
    if (!(_formKey.currentState?.validate() ?? false)) {
      return;
    }

    final success = await ref.read(authControllerProvider.notifier).login(
          identifier: _identifierController.text,
          password: _passwordController.text,
        );
    if (!success || !mounted) {
      return;
    }
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(l10n.loginSuccess)));
    context.go('/home');
  }

  void _forgotPassword() {
    final l10n = AppLocalizations.of(context);
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(l10n.forgotPasswordSoon)));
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
          const AuthTopBar(),
          const SizedBox(height: 24),
          AppStatusPill(label: l10n.loginEyebrow),
          const SizedBox(height: 14),
          AppHeadline(
            title: l10n.loginTitle,
            subtitle: l10n.loginSubtitle,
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
                    controller: _identifierController,
                    label: l10n.emailLabel,
                    hintText: l10n.loginIdentifierHint,
                    prefixIcon: Icons.person_outline_rounded,
                    keyboardType: TextInputType.emailAddress,
                    textInputAction: TextInputAction.next,
                    autofillHints: const [AutofillHints.username],
                    validator: (value) =>
                        AuthValidators.identifier(value, l10n),
                  ),
                  const SizedBox(height: 16),
                  AppTextField(
                    controller: _passwordController,
                    label: l10n.passwordLabel,
                    hintText: l10n.passwordHint,
                    prefixIcon: Icons.lock_outline_rounded,
                    isPassword: true,
                    textInputAction: TextInputAction.done,
                    autofillHints: const [AutofillHints.password],
                    validator: (value) => AuthValidators.password(value, l10n),
                    onFieldSubmitted: (_) => _submit(),
                    labelTrailing: TextButton(
                      onPressed: _forgotPassword,
                      style: TextButton.styleFrom(
                        minimumSize: const Size(48, 32),
                        padding: const EdgeInsets.symmetric(horizontal: 4),
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                      child: Text(
                        l10n.forgotPassword,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: colors.link,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ),
                  if (showError) ...[
                    const SizedBox(height: 16),
                    AppMessageBanner(
                      message: authErrorMessage(l10n, authState.error),
                    ),
                  ],
                  const SizedBox(height: 20),
                  AppButton(
                    label: l10n.loginButton,
                    trailingIcon: Icons.arrow_forward_rounded,
                    isLoading: authState.isLoading,
                    onPressed: _submit,
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              Icon(Icons.shield_outlined, size: 18, color: colors.link),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  l10n.authPrivacyNote,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 28),
          AuthSwitchLink(
            prompt: l10n.noAccount,
            actionLabel: l10n.createAccount,
            onPressed: () => context.go('/register'),
          ),
        ],
      ),
    );
  }
}
