import 'dart:typed_data';

import 'package:image_picker/image_picker.dart';

/// An image selected by the user for the profile photo.
class PickedProfileImage {
  const PickedProfileImage({required this.bytes, required this.filename});

  final Uint8List bytes;
  final String filename;
}

/// Abstraction around image selection so tests can avoid platform plugins.
abstract class ProfileImagePicker {
  Future<PickedProfileImage?> pickImage();
}

/// Gallery picker backed by `image_picker`.
class DeviceProfileImagePicker implements ProfileImagePicker {
  DeviceProfileImagePicker({ImagePicker? picker})
      : _picker = picker ?? ImagePicker();

  final ImagePicker _picker;

  @override
  Future<PickedProfileImage?> pickImage() async {
    final file = await _picker.pickImage(
      source: ImageSource.gallery,
      maxWidth: 1024,
      maxHeight: 1024,
      imageQuality: 85,
    );
    if (file == null) {
      return null;
    }
    final bytes = await file.readAsBytes();
    final name = file.name.trim();
    return PickedProfileImage(
      bytes: bytes,
      filename: name.isEmpty ? 'avatar.jpg' : name,
    );
  }
}
