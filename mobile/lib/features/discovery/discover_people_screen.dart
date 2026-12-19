import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/widgets/widgets.dart';
import '../../l10n/generated/app_localizations.dart';
import '../auth/application/auth_api.dart';
import '../auth/application/auth_models.dart';
import '../auth/validation/auth_error_messages.dart';
import '../profile/widgets/profile_content.dart';
import 'application/discovery_controller.dart';

/// Discover People tab (FR-12, FR-13). Search runs against the backend, which
/// enforces privacy and blocking rules.
class DiscoverPeopleScreen extends ConsumerStatefulWidget {
  const DiscoverPeopleScreen({super.key});

  @override
  ConsumerState<DiscoverPeopleScreen> createState() =>
      _DiscoverPeopleScreenState();
}

class _DiscoverPeopleScreenState extends ConsumerState<DiscoverPeopleScreen> {
  final _controller = TextEditingController();
  final _focusNode = FocusNode();

  @override
  void dispose() {
    _controller.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  void _submit() {
    ref
        .read(discoverySearchControllerProvider.notifier)
        .search(_controller.text);
    _focusNode.unfocus();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final state = ref.watch(discoverySearchControllerProvider);

    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 0),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          LayoutBuilder(
            builder: (context, constraints) {
              final field = AppTextField(
                controller: _controller,
                focusNode: _focusNode,
                label: l10n.searchUsersHint,
                hintText: l10n.searchUsersHint,
                prefixIcon: Icons.search_rounded,
                textInputAction: TextInputAction.search,
                onFieldSubmitted: (_) => _submit(),
              );
              if (constraints.maxWidth < 360) {
                return Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    field,
                    const SizedBox(height: 8),
                    AppButton(label: l10n.searchButton, onPressed: _submit),
                  ],
                );
              }
              return Row(
                children: [
                  Expanded(child: field),
                  const SizedBox(width: 12),
                  AppButton(
                    label: l10n.searchButton,
                    isExpanded: false,
                    onPressed: _submit,
                  ),
                ],
              );
            },
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () => context.push('/discover/qr'),
                  icon: const Icon(Icons.qr_code_2_rounded),
                  label: Text(l10n.myQrCode),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () => context.push('/discover/scan'),
                  icon: const Icon(Icons.qr_code_scanner_rounded),
                  label: Text(l10n.scanQrCode),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: () => context.push('/communities'),
            icon: const Icon(Icons.diversity_3_rounded),
            label: Text(l10n.communitiesTitle),
          ),
          const SizedBox(height: 16),
          Expanded(child: _Results(state: state, l10n: l10n)),
        ],
      ),
    );
  }
}

class _Results extends StatelessWidget {
  const _Results({required this.state, required this.l10n});

  final DiscoverySearchState state;
  final AppLocalizations l10n;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final scheme = theme.colorScheme;

    switch (state.status) {
      case DiscoverySearchStatus.idle:
        return AppEmptyState(
          icon: Icons.explore_outlined,
          title: l10n.searchPrompt,
        );
      case DiscoverySearchStatus.loading:
        return AppLoadingState(message: l10n.profileLoading);
      case DiscoverySearchStatus.error:
        return AppEmptyState(
          icon: Icons.cloud_off_rounded,
          title: l10n.profileLoadFailed,
          message: authErrorMessage(
            l10n,
            state.error is AuthApiException
                ? (state.error as AuthApiException).error
                : AuthError.unknown,
          ),
        );
      case DiscoverySearchStatus.success:
        if (state.results.isEmpty) {
          return AppEmptyState(
            icon: Icons.person_search_rounded,
            title: l10n.noSearchResults,
          );
        }
        return ListView.separated(
          itemCount: state.results.length,
          separatorBuilder: (_, __) => const SizedBox(height: 10),
          itemBuilder: (context, index) {
            final profile = state.results[index];
            return AppCard(
              child: ListTile(
                contentPadding: EdgeInsets.zero,
                leading: ProfileAvatar(
                  displayName: profile.displayName,
                  avatarUrl: profile.avatarUrl,
                  size: 44,
                ),
                title: Text(
                  profile.displayName,
                  style: theme.textTheme.titleSmall?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
                subtitle: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '@${profile.username}',
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: scheme.onSurfaceVariant,
                      ),
                    ),
                    if (profile.bio != null && profile.bio!.trim().isNotEmpty)
                      Text(
                        profile.bio!.trim(),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: theme.textTheme.bodySmall?.copyWith(
                          color: scheme.onSurfaceVariant,
                        ),
                      ),
                  ],
                ),
                trailing: const Icon(Icons.chevron_right_rounded),
                onTap: () => context.push('/profile/${profile.username}'),
              ),
            );
          },
        );
    }
  }
}
