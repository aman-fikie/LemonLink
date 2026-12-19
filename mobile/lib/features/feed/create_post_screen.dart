import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import '../profile/application/profile_image_picker.dart';
import 'application/feed_controller.dart';

class CreatePostScreen extends ConsumerStatefulWidget {
  const CreatePostScreen({super.key});

  @override
  ConsumerState<CreatePostScreen> createState() => _CreatePostScreenState();
}

class _CreatePostScreenState extends ConsumerState<CreatePostScreen> {
  final _bodyController = TextEditingController();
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
    final isMinor =
        ref.read(authControllerProvider).user?.ageBand == '13-17';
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
    _bodyController.dispose();
    super.dispose();
  }

  Future<void> _pickImage() async {
    final picker = DeviceProfileImagePicker();
    final picked = await picker.pickImage();
    if (picked == null || !mounted) return;
    setState(() {
      _imageBytes = picked.bytes;
      _imageFilename = picked.filename;
      _uploadedMediaUrl = null;
    });
  }

  Future<void> _submit() async {
    final l10n = AppLocalizations.of(context);
    final body = _bodyController.text.trim();
    if (body.isEmpty && _imageBytes == null && _uploadedMediaUrl == null) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(l10n.postContentRequired)));
      return;
    }

    String? mediaUrl = _uploadedMediaUrl;
    if (mediaUrl == null && _imageBytes != null) {
      setState(() => _uploading = true);
      try {
        mediaUrl =
            await ref.read(authControllerProvider.notifier).withAccessToken(
                  (token) => ref.read(feedApiProvider).uploadMedia(
                        token,
                        _imageBytes!,
                        _imageFilename ?? 'post.jpg',
                      ),
                );
        _uploadedMediaUrl = mediaUrl;
      } catch (_) {
        if (mounted) {
          setState(() => _uploading = false);
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(l10n.postCreateFailed)),
          );
        }
        return;
      }
      if (mounted) setState(() => _uploading = false);
    }

    final error = await ref.read(feedControllerProvider.notifier).createPost(
          body: body,
          mediaUrl: mediaUrl,
          visibility: _visibility,
        );
    if (!mounted) return;
    if (error == null) {
      context.pop();
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.postCreateFailed)),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final state = ref.watch(feedControllerProvider);

    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.createPostButton),
        actions: [
          TextButton(
            onPressed: state.creating || _uploading ? null : _submit,
            child: state.creating || _uploading
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : Text(l10n.createPostButton),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          TextField(
            controller: _bodyController,
            maxLines: 6,
            decoration: InputDecoration(
              hintText: l10n.postBodyHint,
              border: const OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          if (_imageBytes != null)
            ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: Image.memory(_imageBytes!, fit: BoxFit.cover),
            ),
          TextButton.icon(
            onPressed: _uploading ? null : _pickImage,
            icon: const Icon(Icons.image_outlined),
            label: Text(l10n.attachImageButton),
          ),
          Padding(
            padding: const EdgeInsets.only(top: 4, bottom: 8),
            child: Text(
              l10n.postMediaHelp,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
            ),
          ),
          const SizedBox(height: 12),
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
        ],
      ),
    );
  }
}
