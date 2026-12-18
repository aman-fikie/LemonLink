import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import 'application/community_controller.dart';
import 'application/community_error_text.dart';

class CreateCommunityScreen extends ConsumerStatefulWidget {
  const CreateCommunityScreen({super.key});

  @override
  ConsumerState<CreateCommunityScreen> createState() =>
      _CreateCommunityScreenState();
}

class _CreateCommunityScreenState extends ConsumerState<CreateCommunityScreen> {
  final _nameController = TextEditingController();
  final _descriptionController = TextEditingController();
  final _categoryController = TextEditingController();
  bool _submitting = false;
  Object? _error;

  @override
  void dispose() {
    _nameController.dispose();
    _descriptionController.dispose();
    _categoryController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_submitting) {
      return;
    }
    final name = _nameController.text.trim();
    final description = _descriptionController.text.trim();
    final category = _categoryController.text.trim();
    if (name.length < 3 || name.length > 80) {
      setState(() => _error = _LocalValidationError());
      return;
    }
    if (description.isEmpty || description.length > 500) {
      setState(() => _error = _LocalValidationError());
      return;
    }
    if (category.isEmpty || category.length > 50) {
      setState(() => _error = _LocalValidationError());
      return;
    }

    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final created =
          await ref.read(authControllerProvider.notifier).withAccessToken(
                (token) => ref.read(communitiesApiProvider).createCommunity(
                      token,
                      name: name,
                      description: description,
                      category: category,
                    ),
              );
      if (!mounted) {
        return;
      }
      context.pop(created);
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _submitting = false;
        _error = error;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);

    return AppScaffold(
      appBar: AppBar(title: Text(l10n.createCommunityTitle)),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_error != null) ...[
            AppMessageBanner(
              type: AppMessageBannerType.error,
              message: _error is _LocalValidationError
                  ? l10n.errorValidation
                  : communityErrorMessage(l10n, _error),
            ),
            const SizedBox(height: 12),
          ],
          AppTextField(
            controller: _nameController,
            label: l10n.communityNameLabel,
            hintText: l10n.communityNameHint,
            maxLength: 80,
          ),
          const SizedBox(height: 12),
          AppTextField(
            controller: _descriptionController,
            label: l10n.communityDescriptionLabel,
            hintText: l10n.communityDescriptionHint,
            maxLines: 4,
            maxLength: 500,
          ),
          const SizedBox(height: 12),
          AppTextField(
            controller: _categoryController,
            label: l10n.communityCategoryLabel,
            hintText: l10n.communityCategoryHint,
            maxLength: 50,
          ),
          const SizedBox(height: 20),
          AppButton(
            label: l10n.createCommunitySubmit,
            isLoading: _submitting,
            onPressed: _submitting ? null : _submit,
          ),
        ],
      ),
    );
  }
}

class _LocalValidationError {}
