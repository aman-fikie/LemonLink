import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_controller.dart';
import 'application/moderation_controller.dart';
import 'application/moderation_models.dart';
import 'moderation_error_text.dart';

/// Report form for one target: user, post, story, message, or community.
class ReportScreen extends ConsumerStatefulWidget {
  const ReportScreen({
    super.key,
    required this.targetType,
    required this.targetId,
  });

  final String targetType;
  final String targetId;

  @override
  ConsumerState<ReportScreen> createState() => _ReportScreenState();
}

class _ReportScreenState extends ConsumerState<ReportScreen> {
  final TextEditingController _detailsController = TextEditingController();
  ReportReason _reason = ReportReason.harassment;
  bool _submitting = false;
  Object? _error;

  ReportTargetType get _targetType => ReportTargetType.values.firstWhere(
        (item) => item.wire == widget.targetType,
        orElse: () => ReportTargetType.user,
      );

  @override
  void dispose() {
    _detailsController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final l10n = AppLocalizations.of(context);
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      await ref.read(authControllerProvider.notifier).withAccessToken(
            (token) => ref.read(moderationApiProvider).submitReport(
                  token,
                  targetType: _targetType,
                  targetId: widget.targetId,
                  reason: _reason,
                  details: _detailsController.text,
                ),
          );
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(content: Text(l10n.moderationReportSubmitted)),
        );
      if (context.canPop()) {
        context.pop();
      } else {
        context.go('/home');
      }
    } catch (error) {
      if (!mounted) {
        return;
      }
      setState(() {
        _error = error;
        _submitting = false;
      });
    }
  }

  String _reasonLabel(AppLocalizations l10n, ReportReason reason) {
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

  String _targetTypeLabel(AppLocalizations l10n, ReportTargetType type) {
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

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;

    return AppScaffold(
      scrollable: false,
      appBar: AppBar(
        title: Text(
          _targetTypeLabel(l10n, _targetType),
          style: theme.textTheme.titleMedium?.copyWith(
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 600),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AppCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        l10n.moderationReportReasonLabel,
                        style: theme.textTheme.titleSmall?.copyWith(
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 4),
                      for (final reason in ReportReason.values)
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          dense: true,
                          enabled: !_submitting,
                          onTap: _submitting
                              ? null
                              : () => setState(() => _reason = reason),
                          leading: Icon(
                            _reason == reason
                                ? Icons.radio_button_checked_rounded
                                : Icons.radio_button_unchecked_rounded,
                            color: _reason == reason
                                ? scheme.primary
                                : scheme.onSurfaceVariant,
                          ),
                          title: Text(_reasonLabel(l10n, reason)),
                        ),
                      const SizedBox(height: 12),
                      AppTextField(
                        controller: _detailsController,
                        label: l10n.moderationDetailsLabel,
                        hintText: l10n.moderationDetailsHint,
                        minLines: 3,
                        maxLines: 5,
                        maxLength: 1000,
                        enabled: !_submitting,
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
                const SizedBox(height: 16),
                AppButton(
                  label: l10n.moderationSubmitReportButton,
                  icon: Icons.flag_outlined,
                  isLoading: _submitting,
                  onPressed: _submit,
                ),
                const SizedBox(height: 8),
                Text(
                  l10n.moderationReportPrivacyNote,
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: scheme.onSurfaceVariant,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
