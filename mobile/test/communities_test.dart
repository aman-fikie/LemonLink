import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:lemonlink/app.dart';
import 'package:lemonlink/core/localization/locale_provider.dart';
import 'package:lemonlink/core/router/app_router.dart';
import 'package:lemonlink/core/theme/theme_mode_provider.dart';
import 'package:lemonlink/features/auth/application/auth_api.dart';
import 'package:lemonlink/features/auth/application/auth_controller.dart';
import 'package:lemonlink/features/auth/application/auth_models.dart';
import 'package:lemonlink/features/auth/application/token_store.dart';
import 'package:lemonlink/features/communities/application/community_api.dart';
import 'package:lemonlink/features/communities/application/community_controller.dart';
import 'package:lemonlink/features/communities/application/community_models.dart';
import 'package:lemonlink/features/profile/application/profile_api.dart';
import 'package:lemonlink/features/profile/application/profile_controller.dart';
import 'package:lemonlink/features/profile/application/profile_image_picker.dart';
import 'package:lemonlink/features/profile/application/profile_models.dart';
import 'package:lemonlink/features/stories/application/stories_api.dart';
import 'package:lemonlink/features/stories/application/stories_controller.dart';
import 'package:lemonlink/features/stories/application/stories_models.dart';

class TestTokenStore implements TokenStore {
  TestTokenStore([this.tokens]);

  AuthTokens? tokens;

  @override
  Future<void> clear() async => tokens = null;

  @override
  Future<AuthTokens?> read() async => tokens;

  @override
  Future<void> write(AuthTokens value) async => tokens = value;
}

const _user = AuthUser(
  id: 'user-selam',
  username: 'selam',
  displayName: 'Selam Tadesse',
  email: 'selam@example.com',
);

class TestAuthApi implements AuthApi {
  @override
  Future<AuthSession> login({
    required String identifier,
    required String password,
  }) async =>
      _session();

  @override
  Future<AuthSession> register({
    required String username,
    String? email,
    String? phone,
    required String password,
    required String dateOfBirth,
    required String displayName,
  }) async =>
      _session();

  @override
  Future<AuthSession> refresh(String refreshToken) async => _session();

  @override
  Future<void> logout(String accessToken) async {}

  @override
  Future<AuthUser> getMe(String accessToken) async => _user;

  @override
  Future<AuthUser> updateMe(
    String accessToken, {
    String? displayName,
    String? bio,
    String? locale,
  }) async =>
      _user;

  AuthSession _session() => const AuthSession(
        user: _user,
        tokens: AuthTokens(accessToken: 'access-1', refreshToken: 'refresh-1'),
      );
}

class _StaticProfileApi implements ProfileApi {
  static const _profile = MyProfile(
    id: 'user-selam',
    username: 'selam',
    displayName: 'Selam Tadesse',
    locale: 'en',
  );

  @override
  Future<MyProfile> getMyProfile(String accessToken) async => _profile;

  @override
  Future<MyProfile> createMyProfile(
    String accessToken, {
    required String displayName,
    String? bio,
    String locale = 'en',
  }) async =>
      _profile;

  @override
  Future<MyProfile> updateMyProfile(
    String accessToken, {
    String? displayName,
    String? bio,
    String? locale,
  }) async =>
      _profile;

  @override
  Future<MyProfile> uploadAvatar(
    String accessToken,
    List<int> bytes,
    String filename,
  ) async =>
      _profile;

  @override
  Future<PublicProfile> getPublicProfile(
    String accessToken,
    String username,
  ) async =>
      throw const AuthApiException(AuthError.notFound,
          code: 'PROFILE_NOT_FOUND');
}

class _NoopImagePicker implements ProfileImagePicker {
  @override
  Future<PickedProfileImage?> pickImage() async => null;
}

class _EmptyStoriesApi implements StoriesApi {
  @override
  Future<StoryFeed> getStories(String accessToken) async =>
      const StoryFeed(groups: []);

  @override
  Future<Story> createStory(
    String accessToken, {
    String? caption,
    String? mediaUrl,
    String visibility = 'public',
  }) =>
      throw UnimplementedError();

  @override
  Future<void> deleteStory(String accessToken, String storyId) async {}

  @override
  Future<String> uploadMedia(
    String accessToken,
    Uint8List bytes,
    String filename,
  ) =>
      throw UnimplementedError();
}

CommunityMember _member({
  required String id,
  required String username,
  required String displayName,
  String role = 'member',
}) {
  return CommunityMember(
    id: id,
    username: username,
    displayName: displayName,
    role: role,
    joinedAt: '2026-12-18T09:00:00.000Z',
  );
}

Community _community({
  String id = 'community-1',
  String name = 'Addis Coffee Lovers',
  String description = 'A community for people who love Ethiopian coffee.',
  String category = 'Culture',
  String ownerId = 'user-dawit',
  int memberCount = 2,
  String? myRole,
  String? myRequestStatus,
  List<CommunityMember>? members,
  int? pendingRequestCount,
}) {
  return Community(
    id: id,
    name: name,
    description: description,
    category: category,
    ownerId: ownerId,
    memberCount: memberCount,
    myRole: myRole,
    myRequestStatus: myRequestStatus,
    members: members,
    pendingRequestCount: pendingRequestCount,
    createdAt: '2026-12-18T09:00:00.000Z',
    updatedAt: '2026-12-18T09:00:00.000Z',
  );
}

CommunityJoinRequest _request({
  String id = 'request-1',
  String communityId = 'community-1',
  String userId = 'user-hana',
  String username = 'hana_girma',
  String displayName = 'Hana Girma',
}) {
  return CommunityJoinRequest(
    id: id,
    communityId: communityId,
    user: CommunityRequestUser(
      id: userId,
      username: username,
      displayName: displayName,
    ),
    status: 'pending',
    createdAt: '2026-12-18T10:00:00.000Z',
  );
}

class FakeCommunitiesApi implements CommunitiesApi {
  FakeCommunitiesApi({
    List<Community>? communities,
    this.community,
    List<CommunityJoinRequest>? requests,
  })  : communities = [...?communities],
        requests = [...?requests];

  List<Community> communities;
  Community? community;
  List<CommunityJoinRequest> requests;
  final List<String> calls = [];
  String? lastQuery;
  String? lastCategory;
  int _nextId = 100;

  void _syncList(Community updated) {
    final index = communities.indexWhere((c) => c.id == updated.id);
    if (index != -1) {
      communities[index] = updated;
    }
  }

  @override
  Future<CommunityPage> getCommunities(
    String accessToken, {
    String? query,
    String? category,
    int limit = 20,
    String? cursor,
  }) async {
    calls.add('getCommunities');
    lastQuery = query;
    lastCategory = category;
    final q = query?.trim().toLowerCase() ?? '';
    final filtered = communities.where((community) {
      if (q.isNotEmpty &&
          !'${community.name} ${community.description} ${community.category}'
              .toLowerCase()
              .contains(q)) {
        return false;
      }
      if (category != null &&
          category.trim().isNotEmpty &&
          community.category.toLowerCase() != category.trim().toLowerCase()) {
        return false;
      }
      return true;
    }).toList();
    return CommunityPage(items: filtered, nextCursor: null);
  }

  @override
  Future<Community> getCommunity(String accessToken, String communityId) async {
    calls.add('getCommunity:$communityId');
    final found = community;
    if (found == null || found.id != communityId) {
      throw const AuthApiException(
        AuthError.notFound,
        code: 'COMMUNITY_NOT_FOUND',
      );
    }
    return found;
  }

  @override
  Future<Community> createCommunity(
    String accessToken, {
    required String name,
    required String description,
    required String category,
    String? avatarUrl,
  }) async {
    calls.add('createCommunity');
    final created = _community(
      id: 'community-${_nextId++}',
      name: name,
      description: description,
      category: category,
      ownerId: _user.id,
      memberCount: 1,
      myRole: 'owner',
      members: [
        _member(
          id: _user.id,
          username: _user.username,
          displayName: _user.displayName,
          role: 'owner',
        ),
      ],
      pendingRequestCount: 0,
    );
    communities = [created, ...communities];
    community = created;
    return created;
  }

  @override
  Future<Community> updateCommunity(
    String accessToken,
    String communityId, {
    String? name,
    String? description,
    String? category,
    String? avatarUrl,
  }) async {
    calls.add('updateCommunity:$communityId');
    final current = community!;
    final updated = _community(
      id: current.id,
      name: name ?? current.name,
      description: description ?? current.description,
      category: category ?? current.category,
      ownerId: current.ownerId,
      memberCount: current.memberCount,
      myRole: current.myRole,
      myRequestStatus: current.myRequestStatus,
      members: current.members,
      pendingRequestCount: current.pendingRequestCount,
    );
    community = updated;
    _syncList(updated);
    return updated;
  }

  @override
  Future<CommunityJoinRequest> requestToJoin(
    String accessToken,
    String communityId,
  ) async {
    calls.add('requestToJoin:$communityId');
    final current = community!;
    if (current.isMember) {
      throw const AuthApiException(
        AuthError.unknown,
        code: 'COMMUNITY_ALREADY_MEMBER',
      );
    }
    if (current.hasPendingRequest) {
      throw const AuthApiException(
        AuthError.unknown,
        code: 'COMMUNITY_REQUEST_PENDING',
      );
    }
    final updated = _community(
      id: current.id,
      name: current.name,
      description: current.description,
      category: current.category,
      ownerId: current.ownerId,
      memberCount: current.memberCount,
      myRole: null,
      myRequestStatus: 'pending',
    );
    community = updated;
    _syncList(updated);
    return _request(
      communityId: communityId,
      userId: _user.id,
      username: _user.username,
      displayName: _user.displayName,
    );
  }

  @override
  Future<List<CommunityJoinRequest>> getJoinRequests(
    String accessToken,
    String communityId, {
    String status = 'pending',
  }) async {
    calls.add('getJoinRequests:$communityId:$status');
    return requests.where((r) => r.status == status).toList();
  }

  @override
  Future<CommunityJoinRequest> approveRequest(
    String accessToken,
    String requestId,
  ) async {
    calls.add('approveRequest:$requestId');
    final index = requests.indexWhere((r) => r.id == requestId);
    final request = requests[index];
    requests[index] = CommunityJoinRequest(
      id: request.id,
      communityId: request.communityId,
      user: request.user,
      status: 'approved',
      createdAt: request.createdAt,
      reviewedAt: '2026-12-18T11:00:00.000Z',
      reviewedBy: _user.id,
    );
    requests = requests.where((r) => r.status == 'pending').toList();
    final current = community!;
    final newMember = _member(
      id: request.user.id,
      username: request.user.username,
      displayName: request.user.displayName,
    );
    final members = [...?current.members, newMember];
    final updated = _community(
      id: current.id,
      name: current.name,
      description: current.description,
      category: current.category,
      ownerId: current.ownerId,
      memberCount: members.length,
      myRole: current.myRole,
      members: members,
      pendingRequestCount: requests.length,
    );
    community = updated;
    _syncList(updated);
    return requests.isEmpty
        ? _request(id: requestId, userId: request.user.id)
        : _request(id: requestId, userId: request.user.id);
  }

  @override
  Future<CommunityJoinRequest> rejectRequest(
    String accessToken,
    String requestId,
  ) async {
    calls.add('rejectRequest:$requestId');
    final index = requests.indexWhere((r) => r.id == requestId);
    final request = requests[index];
    requests = requests.where((r) => r.id != requestId).toList();
    final current = community!;
    final updated = _community(
      id: current.id,
      name: current.name,
      description: current.description,
      category: current.category,
      ownerId: current.ownerId,
      memberCount: current.memberCount,
      myRole: current.myRole,
      members: current.members,
      pendingRequestCount: requests.length,
    );
    community = updated;
    _syncList(updated);
    return CommunityJoinRequest(
      id: request.id,
      communityId: request.communityId,
      user: request.user,
      status: 'rejected',
      createdAt: request.createdAt,
      reviewedAt: '2026-12-18T11:00:00.000Z',
      reviewedBy: _user.id,
    );
  }

  @override
  Future<void> removeMember(
    String accessToken,
    String communityId,
    String userId,
  ) async {
    calls.add('removeMember:$communityId:$userId');
    final current = community!;
    if (userId == _user.id) {
      final updated = _community(
        id: current.id,
        name: current.name,
        description: current.description,
        category: current.category,
        ownerId: current.ownerId,
        memberCount: current.memberCount - 1,
        myRole: null,
        myRequestStatus: null,
      );
      community = updated;
      _syncList(updated);
      return;
    }
    final members =
        [...?current.members].where((member) => member.id != userId).toList();
    final updated = _community(
      id: current.id,
      name: current.name,
      description: current.description,
      category: current.category,
      ownerId: current.ownerId,
      memberCount: members.length,
      myRole: current.myRole,
      members: members,
      pendingRequestCount: current.pendingRequestCount,
    );
    community = updated;
    _syncList(updated);
  }

  @override
  Future<Community> updateMemberRole(
    String accessToken,
    String communityId,
    String userId,
    String role,
  ) async {
    calls.add('updateMemberRole:$communityId:$userId:$role');
    final current = community!;
    final members = [...?current.members]
        .map(
          (member) => member.id == userId
              ? _member(
                  id: member.id,
                  username: member.username,
                  displayName: member.displayName,
                  role: role,
                )
              : member,
        )
        .toList();
    final updated = _community(
      id: current.id,
      name: current.name,
      description: current.description,
      category: current.category,
      ownerId: current.ownerId,
      memberCount: current.memberCount,
      myRole: current.myRole,
      members: members,
      pendingRequestCount: current.pendingRequestCount,
    );
    community = updated;
    _syncList(updated);
    return updated;
  }
}

Widget _app({
  required FakeCommunitiesApi api,
  bool signedIn = true,
}) {
  return ProviderScope(
    overrides: [
      authApiProvider.overrideWithValue(TestAuthApi()),
      tokenStoreProvider.overrideWithValue(
        TestTokenStore(
          signedIn
              ? const AuthTokens(
                  accessToken: 'access-1',
                  refreshToken: 'refresh-1',
                )
              : null,
        ),
      ),
      communitiesApiProvider.overrideWithValue(api),
      storiesApiProvider.overrideWithValue(_EmptyStoriesApi()),
      profileApiProvider.overrideWithValue(_StaticProfileApi()),
      profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
      localeProvider.overrideWith((ref) => null),
      themeModeProvider.overrideWith((ref) => ThemeMode.dark),
    ],
    child: const LemonLinkApp(),
  );
}

void _setPhoneViewport(WidgetTester tester) {
  tester.view.physicalSize = const Size(430, 950);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

Future<void> _openCommunities(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 1700));
  await tester.pumpAndSettle();
  await tester.tap(find.text('Discover'));
  await tester.pumpAndSettle();
  await tester.ensureVisible(find.text('Communities'));
  await tester.tap(find.text('Communities'));
  await tester.pumpAndSettle();
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('Communities', () {
    testWidgets('lists communities, searches, and creates a new community', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeCommunitiesApi(
        communities: [
          _community(id: 'community-1', name: 'Addis Coffee Lovers'),
          _community(
            id: 'community-2',
            name: 'Tech Addis',
            description: 'Software meetups',
            category: 'Technology',
          ),
        ],
      );

      await tester.pumpWidget(_app(api: api));
      await _openCommunities(tester);

      expect(find.text('Addis Coffee Lovers'), findsOneWidget);
      expect(find.text('Tech Addis'), findsOneWidget);
      expect(find.textContaining('2 members'), findsNWidgets(2));

      await tester.enterText(find.byType(TextFormField).first, 'coffee');
      await tester.tap(find.text('Search'));
      await tester.pumpAndSettle();
      expect(api.lastQuery, 'coffee');
      expect(find.text('Addis Coffee Lovers'), findsOneWidget);
      expect(find.text('Tech Addis'), findsNothing);

      await tester.tap(find.text('New community'));
      await tester.pumpAndSettle();
      expect(find.text('Create community'), findsWidgets);

      await tester.enterText(
        find.byType(TextFormField).at(0),
        'Buna Circle',
      );
      await tester.enterText(
        find.byType(TextFormField).at(1),
        'Coffee traditions and stories.',
      );
      await tester.enterText(find.byType(TextFormField).at(2), 'Culture');
      await tester.ensureVisible(
        find.widgetWithText(FilledButton, 'Create community'),
      );
      await tester.tap(find.widgetWithText(FilledButton, 'Create community'));
      await tester.pumpAndSettle();

      expect(api.calls, contains('createCommunity'));
      // After creation the details screen opens with the creator as owner.
      expect(find.text('Buna Circle'), findsOneWidget);
      expect(find.text('Owner'), findsOneWidget);
      expect(find.text('Members'), findsOneWidget);
    });

    testWidgets(
        'shows locked member-only content and sends a join request with pending status',
        (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeCommunitiesApi(
        communities: [_community(myRole: null)],
        community: _community(myRole: null),
      );

      await tester.pumpWidget(_app(api: api));
      await _openCommunities(tester);
      await tester.tap(find.text('Addis Coffee Lovers'));
      await tester.pumpAndSettle();

      expect(find.text('Request to join'), findsOneWidget);
      expect(find.text('Members only'), findsOneWidget);
      expect(find.text('Members'), findsNothing);

      await tester.tap(find.text('Request to join'));
      await tester.pumpAndSettle();

      expect(api.calls, contains('requestToJoin:community-1'));
      expect(
          find.text('Your join request is pending approval.'), findsOneWidget);
      final requestCalls =
          api.calls.where((call) => call == 'requestToJoin:community-1').length;
      await tester.tap(find.text('Request to join'), warnIfMissed: false);
      await tester.pumpAndSettle();
      expect(
        api.calls.where((call) => call == 'requestToJoin:community-1').length,
        requestCalls,
      );
      expect(find.text('Members only'), findsOneWidget);
    });

    testWidgets('shows rejected request status and allows a new request', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final api = FakeCommunitiesApi(
        communities: [_community(myRole: null, myRequestStatus: 'rejected')],
        community: _community(myRole: null, myRequestStatus: 'rejected'),
      );

      await tester.pumpWidget(_app(api: api));
      await _openCommunities(tester);
      await tester.tap(find.text('Addis Coffee Lovers'));
      await tester.pumpAndSettle();

      expect(
        find.text('Your join request was rejected. You can request again.'),
        findsOneWidget,
      );
      await tester.tap(find.text('Request to join'));
      await tester.pumpAndSettle();
      expect(api.calls, contains('requestToJoin:community-1'));
      expect(
          find.text('Your join request is pending approval.'), findsOneWidget);
    });

    testWidgets('shows member-only member list and lets a member leave', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final memberCommunity = _community(
        myRole: 'member',
        members: [
          _member(
            id: 'user-dawit',
            username: 'dawit_kebede',
            displayName: 'Dawit Kebede',
            role: 'owner',
          ),
          _member(
            id: _user.id,
            username: _user.username,
            displayName: _user.displayName,
          ),
        ],
      );
      final api = FakeCommunitiesApi(
        communities: [memberCommunity],
        community: memberCommunity,
      );

      await tester.pumpWidget(_app(api: api));
      await _openCommunities(tester);
      await tester.tap(find.text('Addis Coffee Lovers'));
      await tester.pumpAndSettle();

      expect(find.text('Members'), findsOneWidget);
      expect(find.text('Dawit Kebede'), findsOneWidget);
      expect(find.text('Selam Tadesse'), findsOneWidget);
      expect(find.text('Members only'), findsNothing);
      expect(find.text('Join requests'), findsNothing);

      await tester.tap(find.text('Leave community'));
      await tester.pumpAndSettle();
      expect(find.text('Leave community?'), findsOneWidget);
      await tester.tap(find.text('Leave community').last);
      await tester.pumpAndSettle();

      expect(api.calls, contains('removeMember:community-1:user-selam'));
      expect(find.text('Addis Coffee Lovers'), findsOneWidget);
    });

    testWidgets(
        'lets the owner approve requests, promote admins, and blocks owner leave',
        (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final ownerCommunity = _community(
        id: 'community-1',
        name: 'Addis Coffee Lovers',
        ownerId: _user.id,
        myRole: 'owner',
        memberCount: 2,
        members: [
          _member(
            id: _user.id,
            username: _user.username,
            displayName: _user.displayName,
            role: 'owner',
          ),
          _member(
            id: 'user-dawit',
            username: 'dawit_kebede',
            displayName: 'Dawit Kebede',
          ),
        ],
        pendingRequestCount: 1,
      );
      final api = FakeCommunitiesApi(
        communities: [ownerCommunity],
        community: ownerCommunity,
        requests: [_request()],
      );

      await tester.pumpWidget(_app(api: api));
      await _openCommunities(tester);
      await tester.tap(find.text('Addis Coffee Lovers'));
      await tester.pumpAndSettle();

      expect(find.text('Join requests'), findsOneWidget);
      expect(find.text('Hana Girma'), findsOneWidget);
      expect(find.text('Leave community'), findsNothing);
      expect(
        find.text(
            'The owner cannot leave yet. Ownership transfer is not available.'),
        findsOneWidget,
      );

      await tester.tap(find.text('Approve'));
      await tester.pumpAndSettle();
      expect(api.calls, contains('approveRequest:request-1'));
      expect(find.text('Hana Girma'), findsOneWidget);

      // Promote a member through the member menu.
      final menuButtons = find.byType(PopupMenuButton<String>);
      expect(menuButtons, findsNWidgets(2)); // Dawit and Hana, not the owner
      await tester.tap(menuButtons.first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Make admin'));
      await tester.pumpAndSettle();
      expect(
        api.calls,
        contains('updateMemberRole:community-1:user-dawit:admin'),
      );
    });

    testWidgets('lets an admin reject a request and remove a regular member', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final adminCommunity = _community(
        myRole: 'admin',
        memberCount: 3,
        members: [
          _member(
            id: 'user-dawit',
            username: 'dawit_kebede',
            displayName: 'Dawit Kebede',
            role: 'owner',
          ),
          _member(
            id: _user.id,
            username: _user.username,
            displayName: _user.displayName,
            role: 'admin',
          ),
          _member(
            id: 'user-hana',
            username: 'hana_girma',
            displayName: 'Hana Girma',
          ),
        ],
        pendingRequestCount: 1,
      );
      final api = FakeCommunitiesApi(
        communities: [adminCommunity],
        community: adminCommunity,
        requests: [_request(id: 'request-2')],
      );

      await tester.pumpWidget(_app(api: api));
      await _openCommunities(tester);
      await tester.tap(find.text('Addis Coffee Lovers'));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Reject'));
      await tester.pumpAndSettle();
      expect(api.calls, contains('rejectRequest:request-2'));

      // Admin sees the menu on the regular member only.
      final menuButtons = find.byType(PopupMenuButton<String>);
      expect(menuButtons, findsOneWidget);
      await tester.tap(menuButtons.first);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Remove from community'));
      await tester.pumpAndSettle();
      expect(find.text('Remove member?'), findsOneWidget);
      await tester.tap(find.text('Remove').last);
      await tester.pumpAndSettle();
      expect(
        api.calls,
        contains('removeMember:community-1:user-hana'),
      );
    });

    testWidgets(
        'signed-out users are redirected from community routes to login', (
      tester,
    ) async {
      _setPhoneViewport(tester);
      final container = ProviderContainer(
        overrides: [
          authApiProvider.overrideWithValue(TestAuthApi()),
          tokenStoreProvider.overrideWithValue(TestTokenStore()),
          communitiesApiProvider.overrideWithValue(FakeCommunitiesApi()),
          storiesApiProvider.overrideWithValue(_EmptyStoriesApi()),
          profileApiProvider.overrideWithValue(_StaticProfileApi()),
          profileImagePickerProvider.overrideWithValue(_NoopImagePicker()),
          localeProvider.overrideWith((ref) => null),
          themeModeProvider.overrideWith((ref) => ThemeMode.dark),
        ],
      );
      addTearDown(container.dispose);
      final GoRouter router = container.read(appRouterProvider);
      router.go('/communities');

      await tester.pumpWidget(
        UncontrolledProviderScope(
          container: container,
          child: const LemonLinkApp(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Welcome back'), findsOneWidget);

      router.go('/communities/community-1');
      await tester.pumpAndSettle();
      expect(find.text('Welcome back'), findsOneWidget);
    });
  });
}
