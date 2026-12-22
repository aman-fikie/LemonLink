import 'package:material_ui/material_ui.dart';

/// Basic public profile information returned to other registered users.
///
/// The API never sends email, phone, date of birth, password data, role, or
/// status here; this model only holds the permitted fields.
@immutable
class PublicProfile {
  const PublicProfile({
    required this.id,
    required this.username,
    required this.displayName,
    this.bio,
    this.avatarUrl,
    this.coverUrl,
    this.isConnected = false,
    this.canMessage = false,
  });

  final String id;
  final String username;
  final String displayName;
  final String? bio;
  final String? avatarUrl;
  final String? coverUrl;

  /// True when the signed-in user and this user have an accepted connection.
  final bool isConnected;

  /// True when the server allows opening a private conversation with this user.
  final bool canMessage;

  factory PublicProfile.fromJson(Map<String, dynamic> json) {
    return PublicProfile(
      id: json['id'] as String,
      username: json['username'] as String,
      displayName: (json['displayName'] as String?) ?? '',
      bio: json['bio'] as String?,
      avatarUrl: json['avatarUrl'] as String?,
      coverUrl: json['coverUrl'] as String?,
      isConnected: json['isConnected'] == true,
      canMessage: json['canMessage'] == true,
    );
  }
}

/// The signed-in user's own profile, including locale and timestamps.
@immutable
class MyProfile extends PublicProfile {
  const MyProfile({
    required super.id,
    required super.username,
    required super.displayName,
    super.bio,
    super.avatarUrl,
    super.coverUrl,
    super.isConnected,
    super.canMessage,
    this.locale = 'en',
    this.createdAt = '',
    this.updatedAt = '',
  });

  final String locale;
  final String createdAt;
  final String updatedAt;

  factory MyProfile.fromJson(Map<String, dynamic> json) {
    return MyProfile(
      id: json['id'] as String,
      username: json['username'] as String,
      displayName: (json['displayName'] as String?) ?? '',
      bio: json['bio'] as String?,
      avatarUrl: json['avatarUrl'] as String?,
      coverUrl: json['coverUrl'] as String?,
      isConnected: json['isConnected'] == true,
      canMessage: json['canMessage'] == true,
      locale: (json['locale'] as String?) ?? 'en',
      createdAt: (json['createdAt'] as String?) ?? '',
      updatedAt: (json['updatedAt'] as String?) ?? '',
    );
  }
}

/// Loading state of the signed-in user's profile.
enum ProfileLoadStatus { initial, loading, success, error }

/// State for the signed-in user's profile controller.
@immutable
class ProfileState {
  const ProfileState({
    this.status = ProfileLoadStatus.initial,
    this.profile,
    this.error,
    this.isSaving = false,
    this.isUploadingAvatar = false,
  });

  final ProfileLoadStatus status;
  final MyProfile? profile;
  final Object? error;
  final bool isSaving;
  final bool isUploadingAvatar;

  ProfileState copyWith({
    ProfileLoadStatus? status,
    MyProfile? profile,
    bool clearProfile = false,
    Object? error,
    bool clearError = false,
    bool? isSaving,
    bool? isUploadingAvatar,
  }) {
    return ProfileState(
      status: status ?? this.status,
      profile: clearProfile ? null : (profile ?? this.profile),
      error: clearError ? null : (error ?? this.error),
      isSaving: isSaving ?? this.isSaving,
      isUploadingAvatar: isUploadingAvatar ?? this.isUploadingAvatar,
    );
  }
}
