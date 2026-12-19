import 'package:material_ui/material_ui.dart';

import '../../l10n/generated/app_localizations.dart';
import 'application/moderation_models.dart';

String moderationStatusLabel(AppLocalizations l10n, ReportStatus status) {
  switch (status) {
    case ReportStatus.open:
      return l10n.moderationReportStatusOpen;
    case ReportStatus.reviewing:
      return l10n.moderationReportStatusReviewing;
    case ReportStatus.resolved:
      return l10n.moderationReportStatusResolved;
    case ReportStatus.dismissed:
      return l10n.moderationReportStatusDismissed;
  }
}

String moderationReasonLabel(AppLocalizations l10n, ReportReason reason) {
  switch (reason) {
    case ReportReason.harassment:
      return l10n.moderationReasonHarassment;
    case ReportReason.spam:
      return l10n.moderationReasonSpam;
    case ReportReason.impersonation:
      return l10n.moderationReasonImpersonation;
    case ReportReason.other:
      return l10n.moderationReasonOther;
  }
}

String moderationTargetTypeLabel(AppLocalizations l10n, ReportTargetType type) {
  switch (type) {
    case ReportTargetType.user:
      return l10n.moderationReportUserAction;
    case ReportTargetType.post:
      return l10n.moderationReportPostAction;
    case ReportTargetType.story:
      return l10n.moderationReportStoryAction;
    case ReportTargetType.message:
      return l10n.moderationReportMessageAction;
    case ReportTargetType.community:
      return l10n.moderationReportCommunityAction;
  }
}

String moderationHistoryActionLabel(
  AppLocalizations l10n,
  ModerationHistoryItem item,
) {
  switch (item.action) {
    case 'report_status_changed':
      return l10n.moderationHistoryStatusChanged;
    case 'content_removed':
      return l10n.moderationHistoryContentRemoved;
    case 'user_suspended':
      return l10n.moderationHistoryUserSuspended;
    default:
      return l10n.moderationHistoryOther;
  }
}

String formatModerationDate(BuildContext context, String iso) {
  final parsed = DateTime.tryParse(iso)?.toLocal();
  if (parsed == null) {
    return iso;
  }
  return MaterialLocalizations.of(context).formatMediumDate(parsed);
}
