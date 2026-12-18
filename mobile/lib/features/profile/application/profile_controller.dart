import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../auth/application/auth_controller.dart';
import '../../auth/application/auth_models.dart';
import 'profile_api.dart';
import 'profile_image_picker.dart';
import 'profile_models.dart';

/// REST client for profile endpoints. Override in tests with a fake.
final profileApiProvider = Provider<ProfileApi>((ref) => HttpProfileApi());

/// Platform image picker. Override in tests with a fake.
final profileImagePickerProvider = Provider<ProfileImagePicker>(
  (ref) => DeviceProfileImagePicker(),
);

/// State controller for the signed-in user's own profile.
final profileControllerProvider =
    StateNotifierProvider.autoDispose<ProfileController, ProfileState>((ref) {
  return ProfileController(
    ref.watch(profileApiProvider),
    ref.watch(authControllerProvider.notifier),
    ref.watch(profileImagePickerProvider),
  );
});

/// Public profile by username (FR-08, FR-09, FR-11). Blocked, inactive, and
/// unknown profiles all fail with [AuthError.notFound].
final publicProfileProvider =
    FutureProvider.autoDispose.family<PublicProfile, String>((ref, username) {
  final api = ref.watch(profileApiProvider);
  final auth = ref.read(authControllerProvider.notifier);
  return auth.withAccessToken(
    (accessToken) => api.getPublicProfile(accessToken, username),
  );
});

class ProfileController extends StateNotifier<ProfileState> {
  ProfileController(this._api, this._auth, this._picker)
      : super(const ProfileState());

  final ProfileApi _api;
  final AuthController _auth;
  final ProfileImagePicker _picker;

  /// Load the signed-in user's profile from GET /profiles/me.
  Future<void> loadMyProfile() async {
    state = state.copyWith(
      status: ProfileLoadStatus.loading,
      clearError: true,
    );
    try {
      final profile = await _auth.withAccessToken(_api.getMyProfile);
      state = state.copyWith(
        status: ProfileLoadStatus.success,
        profile: profile,
        clearError: true,
      );
    } catch (error) {
      state = state.copyWith(
        status: ProfileLoadStatus.error,
        error: error,
      );
    }
  }

  /// Save display name, bio, and language with PATCH /profiles/me.
  Future<bool> saveProfile({
    required String displayName,
    required String bio,
    required String localeCode,
  }) async {
    state = state.copyWith(
      isSaving: true,
      clearError: true,
    );
    try {
      final profile = await _auth.withAccessToken(
        (accessToken) => _api.updateMyProfile(
          accessToken,
          displayName: displayName.trim(),
          bio: bio.trim(),
          locale: localeCode,
        ),
      );
      state = state.copyWith(
        status: ProfileLoadStatus.success,
        profile: profile,
        isSaving: false,
        clearError: true,
      );
      // Keep the auth state (home greeting, account settings) in sync.
      await _auth.refreshCurrentUser();
      return true;
    } catch (error) {
      state = state.copyWith(isSaving: false, error: error);
      return false;
    }
  }

  /// Pick an image from the gallery and upload it as the profile photo.
  /// Returns true when a new photo was saved; returns false when the picker
  /// was cancelled or the upload failed (check [ProfileState.error]).
  Future<bool> pickAndUploadAvatar() async {
    state = state.copyWith(clearError: true);
    try {
      final picked = await _picker.pickImage();
      if (picked == null) {
        return false;
      }
      state = state.copyWith(isUploadingAvatar: true, clearError: true);
      final profile = await _auth.withAccessToken(
        (accessToken) => _api.uploadAvatar(
          accessToken,
          picked.bytes,
          picked.filename,
        ),
      );
      state = state.copyWith(
        status: ProfileLoadStatus.success,
        profile: profile,
        isUploadingAvatar: false,
        clearError: true,
      );
      return true;
    } catch (error) {
      state = state.copyWith(isUploadingAvatar: false, error: error);
      return false;
    }
  }

  void clearError() {
    state = state.copyWith(clearError: true);
  }
}
