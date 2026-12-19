import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import 'application/moderation_controller.dart';
import 'application/moderation_models.dart';
import 'moderation_error_text.dart';
import 'moderation_labels.dart';

/// Status tracking for reports submitted by the signed-in account.
class MyReportsScreen extends ConsumerWidget {
  const MyReportsScreen({super.key});

  Future<void> _showDetail(
    BuildContext context,
    WidgetRef ref,
    String reportId,
  ) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _MyReportDetailSheet(reportId: reportId),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final reportsAsync = ref.watch(myReportsProvider);

    return AppScaffold(
      scrollable: false,
      appBar: AppBar(title: Text(l10n.moderationMyReportsTitle)),
      body: reportsAsync.when(
        loading: () => AppLoadingState(message: l10n.moderationMyReportsTitle),
        error: (error, _) => AppEmptyState(
          icon: Icons.error_outline_rounded,
          title: l10n.moderationMyReportsLoadFailed,
          message: moderationErrorMessage(l10n, error),
          actionLabel: l10n.retryButton,
          onAction: () => ref.invalidate(myReportsProvider),
        ),
        data: (page) {
          if (page.items.isEmpty) {
            return AppEmptyState(
              icon: Icons.flag_outlined,
              title: l10n.moderationMyReportsEmptyTitle,
              message: l10n.moderationMyReportsEmptyMessage,
            );
          }
          return RefreshIndicator(
            onRefresh: () async => ref.invalidate(myReportsProvider),
            child: ListView.separated(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
              itemCount: page.items.length,
              separatorBuilder: (_, __) => const SizedBox(height: 8),
              itemBuilder: (context, index) {
                final report = page.items[index];
                return _ReportCard(
                  report: report,
                  onTap: () => _showDetail(context, ref, report.id),
                );
              },
            ),
          );
        },
      ),
    );
  }
}

class _MyReportDetailSheet extends ConsumerWidget {
  const _MyReportDetailSheet({required this.reportId});

  final String reportId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final reportAsync = ref.watch(myReportProvider(reportId));

    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.8,
        ),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
          child: reportAsync.when(
            loading: () => const Padding(
              padding: EdgeInsets.all(32),
              child: AppSpinner(),
            ),
            error: (error, _) => Padding(
              padding: const EdgeInsets.symmetric(vertical: 16),
              child: AppMessageBanner(
                type: AppMessageBannerType.error,
                message: moderationErrorMessage(l10n, error),
              ),
            ),
            data: (report) => Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        l10n.moderationReportDetailTitle,
                        style: theme.textTheme.titleMedium?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                    ModerationStatusPill(status: report.status),
                  ],
                ),
                const SizedBox(height: 12),
                _DetailRow(
                  label: l10n.moderationReportTargetLabel(
                    moderationTargetTypeLabel(l10n, report.targetType),
                  ),
                ),
                _DetailRow(
                  label:
                      '${l10n.moderationReportReasonLabelShort}: ${moderationReasonLabel(l10n, report.reason)}',
                ),
                if (report.details != null && report.details!.trim().isNotEmpty)
                  _DetailRow(
                    label:
                        '${l10n.moderationReportDetailsShort}: ${report.details!.trim()}',
                  ),
                _DetailRow(
                  label:
                      '${l10n.moderationReportSubmittedAt}: ${formatModerationDate(context, report.createdAt)}',
                ),
                const SizedBox(height: 16),
                Text(
                  l10n.moderationReportHistoryTitle,
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 8),
                if (report.history.isEmpty)
                  Text(
                    l10n.moderationReportHistoryEmpty,
                    style: theme.textTheme.bodySmall,
                  )
                else
                  for (final item in report.history)
                    ModerationHistoryTile(item: item),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _ReportCard extends StatelessWidget {
  const _ReportCard({required this.report, required this.onTap});

  final ModerationReport report;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.all(14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  moderationTargetTypeLabel(l10n, report.targetType),
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              ModerationStatusPill(status: report.status),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            moderationReasonLabel(l10n, report.reason),
            style: theme.textTheme.bodyMedium,
          ),
          if (report.details != null && report.details!.trim().isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              report.details!.trim(),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: theme.textTheme.bodySmall?.copyWith(
                color: scheme.onSurfaceVariant,
              ),
            ),
          ],
          const SizedBox(height: 6),
          Text(
            formatModerationDate(context, report.createdAt),
            style: theme.textTheme.labelSmall?.copyWith(
              color: scheme.onSurfaceVariant,
            ),
          ),
        ],
      ),
    );
  }
}

class ModerationStatusPill extends StatelessWidget {
  const ModerationStatusPill({super.key, required this.status});

  final ReportStatus status;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    switch (status) {
      case ReportStatus.open:
        return AppStatusPill(
          label: moderationStatusLabel(l10n, status),
          icon: Icons.circle,
          foregroundColor: scheme.onSurfaceVariant,
        );
      case ReportStatus.reviewing:
        return AppStatusPill(
          label: moderationStatusLabel(l10n, status),
          icon: Icons.visibility_outlined,
          foregroundColor: scheme.primary,
        );
      case ReportStatus.resolved:
        return AppStatusPill(
          label: moderationStatusLabel(l10n, status),
          icon: Icons.check_circle_outline_rounded,
          foregroundColor: scheme.primary,
        );
      case ReportStatus.dismissed:
        return AppStatusPill(
          label: moderationStatusLabel(l10n, status),
          icon: Icons.cancel_outlined,
          foregroundColor: scheme.onSurfaceVariant,
        );
    }
  }
}

class ModerationHistoryTile extends StatelessWidget {
  const ModerationHistoryTile({super.key, required this.item});

  final ModerationHistoryItem item;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;
    final note = item.details['note'];
    final moderator = item.moderator;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            moderationHistoryActionLabel(l10n, item),
            style: theme.textTheme.bodyMedium?.copyWith(
              fontWeight: FontWeight.w600,
            ),
          ),
          if (item.toStatus != null)
            Text(
              '${l10n.moderationStatusLabel}: ${moderationStatusLabel(l10n, item.toStatus!)}',
              style: theme.textTheme.bodySmall,
            ),
          if (moderator != null)
            Text(
              l10n.moderationHistoryBy(moderator.displayName),
              style: theme.textTheme.bodySmall,
            ),
          if (note is String && note.trim().isNotEmpty)
            Text(
              l10n.moderationHistoryNote(note.trim()),
              style: theme.textTheme.bodySmall,
            ),
          Text(
            formatModerationDate(context, item.createdAt),
            style: theme.textTheme.labelSmall?.copyWith(
              color: scheme.onSurfaceVariant,
            ),
          ),
        ],
      ),
    );
  }
}

class _DetailRow extends StatelessWidget {
  const _DetailRow({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Text(label, style: theme.textTheme.bodyMedium),
    );
  }
}
