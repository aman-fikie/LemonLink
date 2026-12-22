import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import '../profile/application/profile_controller.dart';
import 'application/stories_controller.dart';

class CreateStoryScreen extends ConsumerStatefulWidget {
  const CreateStoryScreen({super.key});

  @override
  ConsumerState<CreateStoryScreen> createState() => _CreateStoryScreenState();
}

class _CreateStoryScreenState extends ConsumerState<CreateStoryScreen> {
  final _captionController = TextEditingController();
  String _visibility = 'public';
  Uint8List? _imageBytes;
  String? _imageFilename;
  String? _uploadedMediaUrl;
  bool _uploading = false;

  @override
  void initState() {
    super.initState();
    if (ref.read(authControllerProvider).user?.ageBand == '13-17') {
      _visibility = 'connections';
    }
  }

  Future<void> _selectVisibility(String value) async {
    final l10n = AppLocalizations.of(context);
    final isMinor = ref.read(authControllerProvider).user?.ageBand == '13-17';
    if (value == 'public' && isMinor) {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          title: Text(l10n.minorPublicWarningTitle),
          content: Text(l10n.minorPublicWarningBody),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(false),
              child: Text(l10n.minorPublicWarningCancel),
            ),
            FilledButton(
              onPressed: () => Navigator.of(dialogContext).pop(true),
              child: Text(l10n.minorPublicWarningConfirm),
            ),
          ],
        ),
      );
      if (confirmed != true) return;
    }
    if (!mounted) return;
    setState(() => _visibility = value);
  }

  @override
  void dispose() {
    _captionController.dispose();
    super.dispose();
  }

  bool get _canPublish =>
      _captionController.text.trim().isNotEmpty ||
      _imageBytes != null ||
      _uploadedMediaUrl != null;

  Future<void> _pickImage() async {
    final picked = await ref.read(profileImagePickerProvider).pickImage();
    if (picked == null || !mounted) return;
    setState(() {
      _imageBytes = picked.bytes;
      _imageFilename = picked.filename;
      _uploadedMediaUrl = null;
    });
  }

  Future<void> _submit() async {
    final l10n = AppLocalizations.of(context);
    final caption = _captionController.text.trim();
    if (caption.isEmpty && _imageBytes == null && _uploadedMediaUrl == null) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(l10n.storyContentRequired)));
      return;
    }

    String? mediaUrl = _uploadedMediaUrl;
    if (mediaUrl == null && _imageBytes != null) {
      setState(() => _uploading = true);
      try {
        mediaUrl =
            await ref.read(authControllerProvider.notifier).withAccessToken(
                  (token) => ref.read(storiesApiProvider).uploadMedia(
                        token,
                        _imageBytes!,
                        _imageFilename ?? 'story.jpg',
                      ),
                );
        _uploadedMediaUrl = mediaUrl;
      } catch (_) {
        if (mounted) {
          setState(() => _uploading = false);
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(l10n.storyCreateFailed)),
          );
        }
        return;
      }
      if (mounted) setState(() => _uploading = false);
    }

    final error =
        await ref.read(storiesControllerProvider.notifier).createStory(
              caption: caption,
              mediaUrl: mediaUrl,
              visibility: _visibility,
            );
    if (!mounted) return;
    if (error == null) {
      context.pop();
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.storyCreateFailed)),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final state = ref.watch(storiesControllerProvider);
    final busy = state.creating || _uploading;

    return Scaffold(
      appBar: AppBar(title: Text(l10n.createStoryTitle)),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          TextField(
            controller: _captionController,
            maxLength: 300,
            maxLines: 4,
            onChanged: (_) => setState(() {}),
            decoration: InputDecoration(
              hintText: l10n.storyCaptionHint,
              border: const OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 8),
          if (_imageBytes != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Align(
                alignment: Alignment.centerLeft,
                child: SizedBox(
                  height: 260,
                  child: AspectRatio(
                    aspectRatio: 9 / 16,
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: Image.memory(
                        _imageBytes!,
                        fit: BoxFit.cover,
                        width: double.infinity,
                        height: double.infinity,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton.icon(
              onPressed: busy ? null : _pickImage,
              icon: const Icon(Icons.image_outlined),
              label: Text(l10n.attachStoryImageButton),
            ),
          ),
          Padding(
            padding: const EdgeInsets.only(top: 4, bottom: 16),
            child: Text(
              l10n.storyMediaHelp,
              style: theme.textTheme.labelSmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ),
          SegmentedButton<String>(
            segments: [
              ButtonSegment(
                value: 'public',
                label: Text(l10n.visibilityPublic),
                icon: const Icon(Icons.public_rounded),
              ),
              ButtonSegment(
                value: 'connections',
                label: Text(l10n.visibilityConnections),
                icon: const Icon(Icons.group_rounded),
              ),
            ],
            selected: {_visibility},
            onSelectionChanged: (value) {
              _selectVisibility(value.first);
            },
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Icon(
                Icons.schedule_rounded,
                size: 16,
                color: theme.colorScheme.onSurfaceVariant,
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  l10n.storyExpiresIn,
                  style: theme.textTheme.labelSmall?.copyWith(
                    color: theme.colorScheme.onSurfaceVariant,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 20),
          AppButton(
            label: l10n.publishStoryButton,
            isLoading: busy,
            onPressed: busy || !_canPublish ? null : _submit,
          ),
        ],
      ),
    );
  }
}
