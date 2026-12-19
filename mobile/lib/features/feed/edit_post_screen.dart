import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/config/api_config.dart';
import '../../core/widgets/app_empty_state.dart';
import '../../core/widgets/app_loading_indicator.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import '../profile/application/profile_image_picker.dart';
import 'application/feed_controller.dart';

/// Edit an existing post: body, visibility, and optionally replace the image.
class EditPostScreen extends ConsumerStatefulWidget {
  const EditPostScreen({super.key, required this.postId});

  final String postId;

  @override
  ConsumerState<EditPostScreen> createState() => _EditPostScreenState();
}

class _EditPostScreenState extends ConsumerState<EditPostScreen> {
  final _bodyController = TextEditingController();
  String _visibility = 'public';
  String? _existingMediaUrl;
  Uint8List? _imageBytes;
  String? _imageFilename;
  bool _loading = true;
  bool _loadFailed = false;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  @override
  void dispose() {
    _bodyController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final post =
          await ref.read(authControllerProvider.notifier).withAccessToken(
                (token) =>
                    ref.read(feedApiProvider).getPost(token, widget.postId),
              );
      if (!mounted) return;
      setState(() {
        _bodyController.text = post.body;
        _visibility = post.visibility;
        _existingMediaUrl = post.mediaUrl;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _loadFailed = true;
      });
    }
  }

  Future<void> _pickImage() async {
    final picked = await DeviceProfileImagePicker().pickImage();
    if (picked == null || !mounted) return;
    setState(() {
      _imageBytes = picked.bytes;
      _imageFilename = picked.filename;
    });
  }

  Future<void> _save() async {
    final l10n = AppLocalizations.of(context);
    final body = _bodyController.text.trim();
    final hasMedia = _imageBytes != null ||
        (_existingMediaUrl != null && _existingMediaUrl!.isNotEmpty);
    if (body.isEmpty && !hasMedia) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(l10n.postContentRequired)));
      return;
    }

    setState(() => _saving = true);
    try {
      await ref.read(authControllerProvider.notifier).withAccessToken(
        (token) async {
          final api = ref.read(feedApiProvider);
          String? mediaUrl;
          if (_imageBytes != null) {
            mediaUrl = await api.uploadMedia(
              token,
              _imageBytes!,
              _imageFilename ?? 'post.jpg',
            );
          }
          await api.updatePost(
            token,
            widget.postId,
            body: body,
            visibility: _visibility,
            mediaUrl: mediaUrl,
          );
        },
      );
      if (!mounted) return;
      ref.invalidate(postDetailsProvider(widget.postId));
      await ref.read(feedControllerProvider.notifier).load(silent: true);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.postUpdatedMessage)),
      );
      context.pop();
    } catch (_) {
      if (!mounted) return;
      setState(() => _saving = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(l10n.postUpdateFailed)),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);

    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.editPostTitle),
        actions: [
          TextButton(
            onPressed: _loading || _loadFailed || _saving ? null : _save,
            child: _saving
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : Text(l10n.saveChanges),
          ),
        ],
      ),
      body: _loading
          ? AppLoadingState(message: l10n.feedLoading)
          : _loadFailed
              ? AppEmptyState(
                  icon: Icons.error_outline_rounded,
                  title: l10n.postNotAvailable,
                  actionLabel: l10n.retryButton,
                  onAction: () {
                    setState(() {
                      _loading = true;
                      _loadFailed = false;
                    });
                    _load();
                  },
                )
              : ListView(
                  padding: const EdgeInsets.all(20),
                  children: [
                    TextField(
                      controller: _bodyController,
                      maxLines: 6,
                      maxLength: 5000,
                      decoration: InputDecoration(
                        hintText: l10n.postBodyHint,
                        border: const OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 8),
                    if (_imageBytes != null)
                      ClipRRect(
                        borderRadius: BorderRadius.circular(12),
                        child: Image.memory(_imageBytes!, fit: BoxFit.cover),
                      )
                    else if (_existingMediaUrl != null)
                      ClipRRect(
                        borderRadius: BorderRadius.circular(12),
                        child: Image.network(
                          ApiConfig.resolveMediaUrl(_existingMediaUrl)!,
                          fit: BoxFit.cover,
                          errorBuilder: (_, __, ___) => const SizedBox(
                            height: 120,
                            child: Center(
                              child: Icon(Icons.broken_image_outlined),
                            ),
                          ),
                        ),
                      ),
                    TextButton.icon(
                      onPressed: _saving ? null : _pickImage,
                      icon: const Icon(Icons.image_outlined),
                      label: Text(l10n.attachImageButton),
                    ),
                    Text(
                      l10n.postMediaHelp,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                            color:
                                Theme.of(context).colorScheme.onSurfaceVariant,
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
                        setState(() => _visibility = value.first);
                      },
                    ),
                  ],
                ),
    );
  }
}
