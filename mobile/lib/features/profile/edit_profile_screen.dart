import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/localization/locale_provider.dart';
import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/validation/auth_validators.dart';
import 'application/profile_controller.dart';
import 'application/profile_models.dart';
import 'profile_error_text.dart';
import 'widgets/profile_content.dart';

/// Edit profile screen (FR-07). Updates the signed-in user's display name,
/// bio, preferred language, and profile photo through the profiles API.
class EditProfileScreen extends ConsumerStatefulWidget {
  const EditProfileScreen({super.key});

  @override
  ConsumerState<EditProfileScreen> createState() => _EditProfileScreenState();
}

class _EditProfileScreenState extends ConsumerState<EditProfileScreen> {
  final _formKey = GlobalKey<FormState>();
  final _displayNameController = TextEditingController();
  final _bioController = TextEditingController();
  AutovalidateMode _autovalidateMode = AutovalidateMode.disabled;
  bool _seeded = false;
  String _localeCode = 'en';

  @override
  void initState() {
    super.initState();
    Future<void>.microtask(_reload);
  }

  Future<void> _reload() async {
    if (!mounted) {
      return;
    }
    await ref.read(profileControllerProvider.notifier).loadMyProfile();
    if (!mounted) {
      return;
    }
    final profile = ref.read(profileControllerProvider).profile;
    if (profile != null) {
      setState(() => _seedFromProfile(profile));
    }
  }

  @override
  void dispose() {
    _displayNameController.dispose();
    _bioController.dispose();
    super.dispose();
  }

  void _seedFromProfile(MyProfile profile) {
    if (_seeded) {
      return;
    }
    _seeded = true;
    _displayNameController.text = profile.displayName;
    _bioController.text = profile.bio ?? '';
    _localeCode = profile.locale == 'am' ? 'am' : 'en';
  }

  Future<void> _submit() async {
    final l10n = AppLocalizations.of(context);
    FocusScope.of(context).unfocus();
    setState(() => _autovalidateMode = AutovalidateMode.onUserInteraction);
    if (!(_formKey.currentState?.validate() ?? false)) {
      return;
    }

    final success =
        await ref.read(profileControllerProvider.notifier).saveProfile(
              displayName: _displayNameController.text,
              bio: _bioController.text,
              localeCode: _localeCode,
            );
    if (!success || !mounted) {
      return;
    }
    // Keep the app language in sync with the saved preference.
    ref.read(localeProvider.notifier).state = Locale(_localeCode);
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(l10n.profileUpdated)));
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/home');
    }
  }

  Future<void> _changePhoto() async {
    final l10n = AppLocalizations.of(context);
    final success = await ref
        .read(profileControllerProvider.notifier)
        .pickAndUploadAvatar();
    if (success && mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(l10n.profilePhotoUpdated)));
    }
  }

  void _back() {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/home');
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final state = ref.watch(profileControllerProvider);
    final profile = state.profile;

    final Widget body;
    if (profile == null && state.status == ProfileLoadStatus.error) {
      body = Padding(
        padding: const EdgeInsets.only(top: 40),
        child: AppEmptyState(
          icon: Icons.cloud_off_rounded,
          title: l10n.profileLoadFailed,
          message: profileErrorMessage(l10n, state.error),
          actionLabel: l10n.retryButton,
          onAction: _reload,
        ),
      );
    } else if (profile == null) {
      body = Padding(
        padding: const EdgeInsets.only(top: 40),
        child: AppLoadingState(message: l10n.profileLoading),
      );
    } else {
      body = Form(
        key: _formKey,
        autovalidateMode: _autovalidateMode,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            AppSectionHeader(title: l10n.profilePhotoLabel),
            const SizedBox(height: 12),
            AppCard(
              child: Row(
                children: [
                  ProfileAvatar(
                    displayName: profile.displayName,
                    avatarUrl: profile.avatarUrl,
                    size: 72,
                  ),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        AppButton(
                          label: l10n.changePhoto,
                          variant: AppButtonVariant.secondary,
                          icon: Icons.photo_camera_outlined,
                          isExpanded: false,
                          isLoading: state.isUploadingAvatar,
                          onPressed: _changePhoto,
                        ),
                        const SizedBox(height: 8),
                        Text(
                          l10n.profilePhotoHelp,
                          style: theme.textTheme.bodySmall?.copyWith(
                            color: scheme.onSurfaceVariant,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 20),
            AppCard(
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
                    validator: (value) => AuthValidators.displayName(
                      value,
                      l10n,
                    ),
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
                        onSelected: (_) => setState(() => _localeCode = 'en'),
                      ),
                      ChoiceChip(
                        label: Text(l10n.languageAmharic),
                        selected: _localeCode == 'am',
                        onSelected: (_) => setState(() => _localeCode = 'am'),
                      ),
                    ],
                  ),
                  if (state.error != null && !state.isSaving) ...[
                    const SizedBox(height: 14),
                    AppMessageBanner(
                      message: profileErrorMessage(l10n, state.error),
                    ),
                  ],
                  const SizedBox(height: 18),
                  AppButton(
                    label: l10n.saveChanges,
                    trailingIcon: Icons.check_rounded,
                    isLoading: state.isSaving,
                    onPressed: _submit,
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    }

    return AppScaffold(
      appBar: AppBar(
        leading: AppIconButton(
          icon: Icons.arrow_back_rounded,
          tooltip: MaterialLocalizations.of(context).backButtonTooltip,
          onPressed: _back,
        ),
        title: Text(
          l10n.editProfileTitle,
          style: theme.textTheme.titleMedium?.copyWith(
            fontWeight: FontWeight.w700,
          ),
        ),
        centerTitle: false,
        titleSpacing: 4,
      ),
      body: body,
    );
  }
}
