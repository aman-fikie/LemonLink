import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// App theme mode. Dark mode is the primary visual direction of LEMONLINK.
/// The Settings screen switches this provider and the app persists changes.
final themeModeProvider = StateProvider<ThemeMode>((ref) => ThemeMode.dark);
