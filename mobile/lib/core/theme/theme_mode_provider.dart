import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// App theme mode. Dark mode is the primary visual direction of LEMONLINK.
/// A settings screen in a later milestone can switch this provider.
final themeModeProvider = StateProvider<ThemeMode>((ref) => ThemeMode.dark);
