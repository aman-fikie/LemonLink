import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import 'application/moderation_controller.dart';
import 'application/moderation_models.dart';
import 'moderation_error_text.dart';

/// Opens the report screen for any supported report target.
void openReportScreen(
  BuildContext context, {
  required ReportTargetType targetType,
  required String targetId,
}) {
  context.push('/report/${targetType.wire}/${Uri.encodeComponent(targetId)}');
}

/// Shows a confirmation dialog, blocks the user, and reports the result.
Future<bool> confirmBlockUser(
  BuildContext context,
  WidgetRef ref, {
  required String userId,
  required String displayName,
}) async {
  final l10n = AppLocalizations.of(context);
  final scheme = Theme.of(context).colorScheme;
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      title: Text(l10n.moderationBlockConfirmTitle(displayName)),
      content: Text(l10n.moderationBlockConfirmMessage),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(false),
          child: Text(l10n.cancelDialogButton),
        ),
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(true),
          style: TextButton.styleFrom(foregroundColor: scheme.error),
          child: Text(l10n.moderationBlockConfirmButton),
        ),
      ],
    ),
  );
  if (confirmed != true || !context.mounted) {
    return false;
  }
  try {
    await ref.read(authControllerProvider.notifier).withAccessToken(
          (token) => ref.read(moderationApiProvider).blockUser(token, userId),
        );
    ref.invalidate(blockedUsersProvider);
    if (!context.mounted) {
      return true;
    }
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(content: Text(l10n.moderationBlockSuccess)),
      );
    return true;
  } catch (error) {
    if (context.mounted) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(
            content: Text(moderationErrorMessage(l10n, error)),
          ),
        );
    }
    return false;
  }
}

/// Shows a confirmation dialog, unblocks the user, and reports the result.
Future<bool> confirmUnblockUser(
  BuildContext context,
  WidgetRef ref, {
  required String userId,
  required String displayName,
}) async {
  final l10n = AppLocalizations.of(context);
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      title: Text(l10n.moderationUnblockConfirmTitle(displayName)),
      content: Text(l10n.moderationUnblockConfirmMessage),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(false),
          child: Text(l10n.cancelDialogButton),
        ),
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(true),
          child: Text(l10n.moderationUnblockAction),
        ),
      ],
    ),
  );
  if (confirmed != true || !context.mounted) {
    return false;
  }
  try {
    await ref.read(authControllerProvider.notifier).withAccessToken(
          (token) => ref.read(moderationApiProvider).unblockUser(token, userId),
        );
    ref.invalidate(blockedUsersProvider);
    if (!context.mounted) {
      return true;
    }
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(content: Text(l10n.moderationUnblockSuccess)),
      );
    return true;
  } catch (error) {
    if (context.mounted) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(
            content: Text(moderationErrorMessage(l10n, error)),
          ),
        );
    }
    return false;
  }
}
