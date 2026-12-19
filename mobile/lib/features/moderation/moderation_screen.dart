import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import 'application/moderation_controller.dart';
import 'application/moderation_models.dart';
import 'moderation_error_text.dart';
import 'moderation_labels.dart';
import 'my_reports_screen.dart';

/// Platform moderator queue. Only accessible to accounts with the moderator
/// role; the backend enforces the same rule on every moderation endpoint.
class ModerationScreen extends ConsumerStatefulWidget {
  const ModerationScreen({super.key});

  @override
  ConsumerState<ModerationScreen> createState() => _ModerationScreenState();
}

class _ModerationScreenState extends ConsumerState<ModerationScreen> {
  ReportStatus _status = ReportStatus.open;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final reportsAsync = ref.watch(moderationReportsProvider(_status));

    return AppScaffold(
      scrollable: false,
      appBar: AppBar(title: Text(l10n.moderationPanelTitle)),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final status in ReportStatus.values)
                  ChoiceChip(
                    label: Text(moderationStatusLabel(l10n, status)),
                    selected: _status == status,
                    onSelected: (_) => setState(() => _status = status),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 4),
          Expanded(
            child: reportsAsync.when(
              loading: () =>
                  AppLoadingState(message: l10n.moderationPanelTitle),
              error: (error, _) => AppEmptyState(
                icon: Icons.error_outline_rounded,
                title: l10n.moderationQueueLoadFailed,
                message: moderationErrorMessage(l10n, error),
                actionLabel: l10n.retryButton,
                onAction: () =>
                    ref.invalidate(moderationReportsProvider(_status)),
              ),
              data: (page) {
                if (page.items.isEmpty) {
                  return AppEmptyState(
                    icon: Icons.inbox_outlined,
                    title: l10n.moderationQueueEmpty,
                    message: mooderationQueueHint(l10n, _status),
                  );
                }
                return RefreshIndicator(
                  onRefresh: () async =>
                      ref.invalidate(moderationReportsProvider(_status)),
                  child: ListView.separated(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                    itemCount: page.items.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 8),
                    itemBuilder: (context, index) {
                      final report = page.items[index];
                      return AppCard(
                        onTap: () =>
                            context.push('/moderation/reports/${report.id}'),
                        padding: const EdgeInsets.all(14),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    moderationTargetTypeLabel(
                                      l10n,
                                      report.targetType,
                                    ),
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
                              l10n.moderationReportedBy(
                                report.reporter.displayName,
                              ),
                              style: theme.textTheme.bodySmall,
                            ),
                            const SizedBox(height: 2),
                            Text(
                              moderationReasonLabel(l10n, report.reason),
                              style: theme.textTheme.bodyMedium,
                            ),
                            if (report.details != null &&
                                report.details!.trim().isNotEmpty) ...[
                              const SizedBox(height: 2),
                              Text(
                                report.details!.trim(),
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: theme.textTheme.bodySmall,
                              ),
                            ],
                            const SizedBox(height: 4),
                            Text(
                              formatModerationDate(context, report.createdAt),
                              style: theme.textTheme.labelSmall?.copyWith(
                                color: theme.colorScheme.onSurfaceVariant,
                              ),
                            ),
                          ],
                        ),
                      );
                    },
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }

  String mooderationQueueHint(AppLocalizations l10n, ReportStatus status) {
    return l10n.moderationQueueEmptyHint(moderationStatusLabel(l10n, status));
  }
}

/// Full report view with moderator status and action controls.
class ModerationReportScreen extends ConsumerStatefulWidget {
  const ModerationReportScreen({super.key, required this.reportId});

  final String reportId;

  @override
  ConsumerState<ModerationReportScreen> createState() =>
      _ModerationReportScreenState();
}

class _ModerationReportScreenState
    extends ConsumerState<ModerationReportScreen> {
  final TextEditingController _noteController = TextEditingController();
  ReportStatus? _selectedStatus;
  ModerationAction _action = ModerationAction.none;
  bool _saving = false;
  Object? _error;

  @override
  void dispose() {
    _noteController.dispose();
    super.dispose();
  }

  List<ModerationAction> _actionsFor(ReportTargetType type) {
    return [
      ModerationAction.none,
      if (type == ReportTargetType.post ||
          type == ReportTargetType.story ||
          type == ReportTargetType.message)
        ModerationAction.removeContent,
      if (type != ReportTargetType.community) ModerationAction.suspendUser,
    ];
  }

  Future<void> _save(ModerationReport report) async {
    final l10n = AppLocalizations.of(context);
    final status = _selectedStatus ?? report.status;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final updated =
          await ref.read(authControllerProvider.notifier).withAccessToken(
                (token) => ref.read(moderationApiProvider).updateReport(
                      token,
                      report.id,
                      status: status,
                      action: _action,
                      note: _noteController.text,
                    ),
              );
      if (!mounted) {
        return;
      }
      setState(() {
        _saving = false;
        _selectedStatus = updated.status;
        _action = ModerationAction.none;
      });
      _noteController.clear();
      ref.invalidate(moderationReportsProvider);
      ref.invalidate(moderationReportProvider(widget.reportId));
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(content: Text(l10n.moderationUpdatedSuccess)),
        );
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _saving = false;
        _error = error;
      });
    }
  }

  String _actionLabel(AppLocalizations l10n, ModerationAction action) {
    switch (action) {
      case ModerationAction.none:
        return l10n.moderationActionNone;
      case ModerationAction.removeContent:
        return l10n.moderationActionRemoveContent;
      case ModerationAction.suspendUser:
        return l10n.moderationActionSuspendUser;
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final reportAsync = ref.watch(moderationReportProvider(widget.reportId));

    return AppScaffold(
      scrollable: false,
      appBar: AppBar(title: Text(l10n.moderationReportDetailTitle)),
      body: reportAsync.when(
        loading: () =>
            AppLoadingState(message: l10n.moderationReportDetailTitle),
        error: (error, _) => AppEmptyState(
          icon: Icons.error_outline_rounded,
          title: l10n.moderationDetailLoadFailed,
          message: moderationErrorMessage(l10n, error),
          actionLabel: l10n.retryButton,
          onAction: () =>
              ref.invalidate(moderationReportProvider(widget.reportId)),
        ),
        data: (report) {
          final status = _selectedStatus ?? report.status;
          final isClosed = report.status.isClosed;
          return SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
            child: Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 600),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    AppCard(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  moderationTargetTypeLabel(
                                    l10n,
                                    report.targetType,
                                  ),
                                  style: theme.textTheme.titleMedium?.copyWith(
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                              ),
                              ModerationStatusPill(status: report.status),
                            ],
                          ),
                          const SizedBox(height: 8),
                          Text(
                            l10n.moderationReportTargetLabel(
                              moderationTargetTypeLabel(
                                l10n,
                                report.targetType,
                              ),
                            ),
                            style: theme.textTheme.bodyMedium,
                          ),
                          const SizedBox(height: 4),
                          Text(
                            l10n.moderationReportedBy(
                              report.reporter.displayName,
                            ),
                            style: theme.textTheme.bodySmall,
                          ),
                          const SizedBox(height: 10),
                          Text(
                            '${l10n.moderationReportReasonLabelShort}: ${moderationReasonLabel(l10n, report.reason)}',
                            style: theme.textTheme.bodyMedium,
                          ),
                          if (report.details != null &&
                              report.details!.trim().isNotEmpty) ...[
                            const SizedBox(height: 6),
                            Text(
                              '${l10n.moderationReportDetailsShort}: ${report.details!.trim()}',
                              style: theme.textTheme.bodyMedium,
                            ),
                          ],
                          const SizedBox(height: 6),
                          Text(
                            '${l10n.moderationReportSubmittedAt}: ${formatModerationDate(context, report.createdAt)}',
                            style: theme.textTheme.labelSmall?.copyWith(
                              color: theme.colorScheme.onSurfaceVariant,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 16),
                    if (isClosed)
                      AppMessageBanner(
                        type: AppMessageBannerType.info,
                        message: l10n.moderationClosedLabel,
                      )
                    else
                      AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Text(
                              l10n.moderationStatusLabel,
                              style: theme.textTheme.titleSmall?.copyWith(
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            const SizedBox(height: 8),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                                for (final item in ReportStatus.values)
                                  ChoiceChip(
                                    label: Text(
                                      moderationStatusLabel(l10n, item),
                                    ),
                                    selected: status == item,
                                    onSelected: _saving
                                        ? null
                                        : (_) => setState(
                                              () => _selectedStatus = item,
                                            ),
                                  ),
                              ],
                            ),
                            const SizedBox(height: 14),
                            Text(
                              l10n.moderationActionLabel,
                              style: theme.textTheme.titleSmall?.copyWith(
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            const SizedBox(height: 8),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              children: [
                                for (final action
                                    in _actionsFor(report.targetType))
                                  ChoiceChip(
                                    label: Text(_actionLabel(l10n, action)),
                                    selected: _action == action,
                                    onSelected: _saving
                                        ? null
                                        : (_) =>
                                            setState(() => _action = action),
                                  ),
                              ],
                            ),
                            const SizedBox(height: 14),
                            AppTextField(
                              controller: _noteController,
                              label: l10n.moderationNoteLabel,
                              hintText: l10n.moderationNoteHint,
                              minLines: 2,
                              maxLines: 4,
                              maxLength: 1000,
                              enabled: !_saving,
                              textCapitalization: TextCapitalization.sentences,
                            ),
                          ],
                        ),
                      ),
                    if (_error != null) ...[
                      const SizedBox(height: 12),
                      AppMessageBanner(
                        type: AppMessageBannerType.error,
                        message: moderationErrorMessage(l10n, _error),
                      ),
                    ],
                    if (!isClosed) ...[
                      const SizedBox(height: 16),
                      AppButton(
                        label: l10n.moderationUpdateButton,
                        isLoading: _saving,
                        onPressed: () => _save(report),
                      ),
                    ],
                    const SizedBox(height: 20),
                    Text(
                      l10n.moderationReportHistoryTitle,
                      style: theme.textTheme.titleSmall?.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 8),
                    AppCard(
                      child: report.history.isEmpty
                          ? Text(
                              l10n.moderationReportHistoryEmpty,
                              style: theme.textTheme.bodySmall,
                            )
                          : Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                for (final item in report.history)
                                  ModerationHistoryTile(item: item),
                              ],
                            ),
                    ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}
