import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import 'application/auth_controller.dart';
import 'application/auth_models.dart';
import 'validation/auth_error_messages.dart';
import 'validation/auth_validators.dart';
import 'widgets/auth_top_bar.dart';

/// Create account screen from the Stitch design.
///
/// Creates the account through the LEMONLINK API. The age gate (13+) is
/// checked on the form and enforced again by the server.
class RegisterScreen extends ConsumerStatefulWidget {
  const RegisterScreen({super.key});

  @override
  ConsumerState<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends ConsumerState<RegisterScreen> {
  final _formKey = GlobalKey<FormState>();
  final _fullNameController = TextEditingController();
  final _usernameController = TextEditingController();
  final _identifierController = TextEditingController();
  final _passwordController = TextEditingController();
  final _dobController = TextEditingController();

  AutovalidateMode _autovalidateMode = AutovalidateMode.disabled;
  DateTime? _birthDate;
  bool _agreed = false;
  bool _agreementError = false;

  @override
  void dispose() {
    _fullNameController.dispose();
    _usernameController.dispose();
    _identifierController.dispose();
    _passwordController.dispose();
    _dobController.dispose();
    super.dispose();
  }

  String _formatDate(DateTime date) {
    final day = date.day.toString().padLeft(2, '0');
    final month = date.month.toString().padLeft(2, '0');
    return '$day/$month/${date.year}';
  }

  String _formatIsoDate(DateTime date) {
    final month = date.month.toString().padLeft(2, '0');
    final day = date.day.toString().padLeft(2, '0');
    return '${date.year.toString().padLeft(4, '0')}-$month-$day';
  }

  Future<void> _pickDate() async {
    final l10n = AppLocalizations.of(context);
    final now = DateTime.now();
    final lastAllowed = DateTime(now.year - 13, now.month, now.day);
    final picked = await showDatePicker(
      context: context,
      initialDate: _birthDate ?? DateTime(now.year - 18, now.month, now.day),
      firstDate: DateTime(1900),
      lastDate: lastAllowed,
      helpText: l10n.dobLabel,
    );
    if (picked == null || !mounted) {
      return;
    }
    setState(() {
      _birthDate = picked;
      _dobController.text = _formatDate(picked);
    });
    _formKey.currentState?.validate();
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    setState(() {
      _autovalidateMode = AutovalidateMode.onUserInteraction;
      _agreementError = !_agreed;
    });
    if (!(_formKey.currentState?.validate() ?? false) || !_agreed) {
      return;
    }

    final success = await ref.read(authControllerProvider.notifier).register(
          fullName: _fullNameController.text,
          username: _usernameController.text,
          identifier: _identifierController.text,
          password: _passwordController.text,
          dateOfBirth: _formatIsoDate(_birthDate!),
        );
    if (!success || !mounted) {
      return;
    }
    // Email/SMS verification is not implemented: the SRS method is still an
    // open decision. Registration signs the user in and opens profile setup.
    context.go('/profile-setup');
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final authState = ref.watch(authControllerProvider);
    final showError =
        authState.status == AuthActionStatus.error && authState.error != null;

    return AppScaffold(
      resizeToAvoidBottomInset: true,
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AuthTopBar(onBack: () => context.go('/welcome')),
          const SizedBox(height: 16),
          AppHeadline(
            title: l10n.registerTitle,
            subtitle: l10n.registerSubtitle,
          ),
          const SizedBox(height: 20),
          AppCard(
            padding: const EdgeInsets.all(16),
            child: Form(
              key: _formKey,
              autovalidateMode: _autovalidateMode,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  AppTextField(
                    controller: _fullNameController,
                    label: l10n.fullNameLabel,
                    hintText: l10n.fullNameHint,
                    textCapitalization: TextCapitalization.words,
                    textInputAction: TextInputAction.next,
                    autofillHints: const [AutofillHints.name],
                    validator: (value) => AuthValidators.fullName(value, l10n),
                  ),
                  const SizedBox(height: 16),
                  AppTextField(
                    controller: _usernameController,
                    label: l10n.usernameLabel,
                    hintText: l10n.usernameHint,
                    prefixIcon: Icons.alternate_email_rounded,
                    textInputAction: TextInputAction.next,
                    autofillHints: const [AutofillHints.newUsername],
                    validator: (value) => AuthValidators.username(value, l10n),
                  ),
                  const SizedBox(height: 16),
                  AppTextField(
                    controller: _identifierController,
                    label: l10n.emailLabel,
                    hintText: l10n.emailHint,
                    prefixIcon: Icons.mail_outline_rounded,
                    keyboardType: TextInputType.emailAddress,
                    textInputAction: TextInputAction.next,
                    validator: (value) =>
                        AuthValidators.identifier(value, l10n),
                  ),
                  const SizedBox(height: 16),
                  AppTextField(
                    controller: _passwordController,
                    label: l10n.passwordLabel,
                    hintText: l10n.passwordCreateHint,
                    prefixIcon: Icons.lock_outline_rounded,
                    isPassword: true,
                    textInputAction: TextInputAction.next,
                    autofillHints: const [AutofillHints.newPassword],
                    validator: (value) => AuthValidators.password(value, l10n),
                  ),
                  const SizedBox(height: 16),
                  AppTextField(
                    controller: _dobController,
                    label: l10n.dobLabel,
                    hintText: l10n.dobHint,
                    suffixIcon: Icons.calendar_today_outlined,
                    readOnly: true,
                    onTap: _pickDate,
                    helperText: l10n.registerDobHelper,
                    validator: (_) =>
                        AuthValidators.dateOfBirth(_birthDate, l10n),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      SizedBox(
                        width: 32,
                        height: 32,
                        child: Checkbox(
                          value: _agreed,
                          onChanged: (value) {
                            setState(() {
                              _agreed = value ?? false;
                              if (_agreed) {
                                _agreementError = false;
                              }
                            });
                          },
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: GestureDetector(
                          behavior: HitTestBehavior.opaque,
                          onTap: () {
                            setState(() {
                              _agreed = !_agreed;
                              if (_agreed) {
                                _agreementError = false;
                              }
                            });
                          },
                          child: Padding(
                            padding: const EdgeInsets.only(top: 6),
                            child: Text(
                              l10n.registerTerms,
                              style: theme.textTheme.bodySmall?.copyWith(
                                color: theme.colorScheme.onSurfaceVariant,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                  if (_agreementError) ...[
                    const SizedBox(height: 6),
                    Text(
                      l10n.validationAgreementRequired,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.error,
                      ),
                    ),
                  ],
                  if (showError) ...[
                    const SizedBox(height: 14),
                    AppMessageBanner(
                      message: authErrorMessage(l10n, authState.error),
                    ),
                  ],
                  const SizedBox(height: 18),
                  AppButton(
                    label: l10n.signUpButton,
                    trailingIcon: Icons.arrow_forward_rounded,
                    isLoading: authState.isLoading,
                    onPressed: _submit,
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 20),
          AuthSwitchLink(
            prompt: l10n.haveAccount,
            actionLabel: l10n.loginButton,
            onPressed: () => context.go('/login'),
          ),
        ],
      ),
    );
  }
}
