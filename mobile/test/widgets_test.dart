import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lemonlink/core/theme/app_colors.dart';
import 'package:lemonlink/core/theme/app_theme.dart';
import 'package:lemonlink/core/theme/theme_mode_provider.dart';
import 'package:lemonlink/core/widgets/widgets.dart';
import 'package:lemonlink/l10n/generated/app_localizations.dart';

Widget _testApp(
  Widget child, {
  ThemeData? theme,
  Locale locale = const Locale('en'),
}) {
  return MaterialApp(
    theme: theme ?? AppTheme.dark,
    locale: locale,
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    home: Scaffold(body: Center(child: child)),
  );
}

void main() {
  group('Theme mode', () {
    test('defaults to dark mode', () {
      final container = ProviderContainer();
      addTearDown(container.dispose);

      expect(container.read(themeModeProvider), ThemeMode.dark);
    });
  });

  group('AppButton', () {
    testWidgets('primary button has an accessible height and calls onPressed', (
      tester,
    ) async {
      var tapped = false;
      await tester.pumpWidget(
        _testApp(
          AppButton(
            label: 'Continue',
            onPressed: () => tapped = true,
            trailingIcon: Icons.arrow_forward_rounded,
          ),
        ),
      );

      expect(find.text('Continue'), findsOneWidget);
      expect(
        tester.getSize(find.byType(FilledButton)).height,
        greaterThanOrEqualTo(AppButton.minHeight),
      );

      await tester.tap(find.byType(FilledButton));
      expect(tapped, isTrue);
    });

    testWidgets('loading state shows a spinner and blocks taps',
        (tester) async {
      var tapped = false;
      await tester.pumpWidget(
        _testApp(
          AppButton(
            label: 'Saving',
            isLoading: true,
            onPressed: () => tapped = true,
          ),
        ),
      );

      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      await tester.tap(find.byType(FilledButton));
      expect(tapped, isFalse);
    });

    testWidgets('secondary and ghost variants use their button types', (
      tester,
    ) async {
      await tester.pumpWidget(
        _testApp(
          Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              AppButton(
                label: 'Secondary',
                variant: AppButtonVariant.secondary,
                isExpanded: false,
                onPressed: () {},
              ),
              AppButton(
                label: 'Ghost',
                variant: AppButtonVariant.ghost,
                isExpanded: false,
                onPressed: () {},
              ),
            ],
          ),
        ),
      );

      expect(find.byType(OutlinedButton), findsOneWidget);
      expect(find.byType(TextButton), findsOneWidget);
    });

    testWidgets('disabled button does not call onPressed', (tester) async {
      await tester.pumpWidget(
        _testApp(const AppButton(label: 'Disabled', onPressed: null)),
      );

      await tester.tap(find.byType(FilledButton));
      expect(find.text('Disabled'), findsOneWidget);
    });

    testWidgets('light theme primary uses bright green with black text', (
      tester,
    ) async {
      await tester.pumpWidget(
        _testApp(
          AppButton(label: 'Log In', onPressed: () {}),
          theme: AppTheme.light,
        ),
      );

      final button = tester.widget<FilledButton>(find.byType(FilledButton));
      expect(
        button.style?.backgroundColor?.resolve(<WidgetState>{}),
        AppColors.brightGreen,
      );
      expect(
        button.style?.foregroundColor?.resolve(<WidgetState>{}),
        AppColors.black,
      );
    });

    testWidgets('AppIconButton keeps a 48 px touch target', (tester) async {
      await tester.pumpWidget(
        _testApp(
          AppIconButton(
            icon: Icons.notifications_none_rounded,
            tooltip: 'Notifications',
            onPressed: () {},
          ),
        ),
      );

      final size = tester.getSize(find.byType(IconButton));
      expect(size.width, greaterThanOrEqualTo(48));
      expect(size.height, greaterThanOrEqualTo(48));
    });
  });

  group('AppTextField', () {
    testWidgets('shows label, hint, and accepts input', (tester) async {
      final controller = TextEditingController();
      addTearDown(controller.dispose);

      await tester.pumpWidget(
        _testApp(
          AppTextField(
            label: 'Username',
            hintText: 'yourname',
            prefixIcon: Icons.alternate_email,
            controller: controller,
          ),
        ),
      );

      expect(find.text('Username'), findsOneWidget);
      expect(find.text('yourname'), findsOneWidget);

      await tester.enterText(find.byType(TextFormField), 'lemonlover');
      expect(controller.text, 'lemonlover');
    });

    testWidgets('password mode starts hidden and toggles visibility', (
      tester,
    ) async {
      await tester.pumpWidget(
        _testApp(const AppTextField(label: 'Password', isPassword: true)),
      );

      EditableText editable() {
        return tester.widget<EditableText>(find.byType(EditableText));
      }

      expect(editable().obscureText, isTrue);

      await tester.tap(find.byIcon(Icons.visibility_outlined));
      await tester.pump();

      expect(editable().obscureText, isFalse);
      expect(find.byIcon(Icons.visibility_off_outlined), findsOneWidget);
    });

    testWidgets('validation error appears inside a Form', (tester) async {
      final formKey = GlobalKey<FormState>();

      await tester.pumpWidget(
        _testApp(
          Form(
            key: formKey,
            child: AppTextField(
              label: 'Email',
              validator: (value) =>
                  (value == null || value.isEmpty) ? 'Email is required' : null,
            ),
          ),
        ),
      );

      expect(formKey.currentState!.validate(), isFalse);
      await tester.pump();

      expect(find.text('Email is required'), findsOneWidget);
    });

    testWidgets('Amharic label and helper text render', (tester) async {
      await tester.pumpWidget(
        _testApp(
          const AppTextField(
            label: 'የተጠቃሚ ስም',
            hintText: 'ስምዎን ይጻፉ',
            helperText: 'ቢያንስ 3 ፊደላት',
          ),
          locale: const Locale('am'),
        ),
      );

      expect(find.text('የተጠቃሚ ስም'), findsOneWidget);
      expect(find.text('ስምዎን ይጻፉ'), findsOneWidget);
      expect(find.text('ቢያንስ 3 ፊደላት'), findsOneWidget);
    });
  });

  group('AppCard', () {
    testWidgets('renders child and handles taps', (tester) async {
      var tapped = false;
      await tester.pumpWidget(
        _testApp(
          AppCard(
            onTap: () => tapped = true,
            child: const Text('Card content'),
          ),
        ),
      );

      expect(find.text('Card content'), findsOneWidget);
      await tester.tap(find.text('Card content'));
      expect(tapped, isTrue);
    });

    testWidgets('works without a tap handler', (tester) async {
      await tester.pumpWidget(
        _testApp(const AppCard(child: Text('Static card'))),
      );

      expect(find.text('Static card'), findsOneWidget);
      expect(find.byType(InkWell), findsNothing);
    });
  });

  group('Loading indicators', () {
    testWidgets('spinner and linear loader render', (tester) async {
      await tester.pumpWidget(
        _testApp(
          const Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              AppSpinner(),
              SizedBox(width: 120, child: AppLinearLoader()),
            ],
          ),
        ),
      );

      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      expect(find.byType(LinearProgressIndicator), findsOneWidget);
    });

    testWidgets('loading state shows its message', (tester) async {
      await tester.pumpWidget(
        _testApp(const AppLoadingState(message: 'Preparing your space...')),
      );

      expect(find.text('Preparing your space...'), findsOneWidget);
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
    });
  });

  group('AppEmptyState', () {
    testWidgets('shows icon, title, message, and action', (tester) async {
      var tapped = false;
      await tester.pumpWidget(
        _testApp(
          AppEmptyState(
            icon: Icons.chat_bubble_outline_rounded,
            title: 'No conversations yet',
            message: 'Connect with someone to start chatting.',
            actionLabel: 'Discover people',
            onAction: () => tapped = true,
          ),
        ),
      );

      expect(find.text('No conversations yet'), findsOneWidget);
      expect(
        find.text('Connect with someone to start chatting.'),
        findsOneWidget,
      );

      await tester.tap(find.text('Discover people'));
      expect(tapped, isTrue);
    });
  });

  group('AppBottomNavigation', () {
    const destinations = <AppNavDestination>[
      AppNavDestination(
        label: 'Home',
        icon: Icons.home_outlined,
        selectedIcon: Icons.home_rounded,
      ),
      AppNavDestination(
        label: 'Discover',
        icon: Icons.explore_outlined,
        selectedIcon: Icons.explore,
      ),
      AppNavDestination(
        label: 'Messages',
        icon: Icons.chat_bubble_outline_rounded,
        selectedIcon: Icons.chat_bubble_rounded,
      ),
      AppNavDestination(
        label: 'Profile',
        icon: Icons.person_outline_rounded,
        selectedIcon: Icons.person_rounded,
      ),
    ];

    testWidgets('shows four destinations, center action, and handles taps', (
      tester,
    ) async {
      var selected = -1;
      var lemonTapped = false;

      await tester.pumpWidget(
        _testApp(
          SizedBox(
            width: 420,
            child: AppBottomNavigation(
              destinations: destinations,
              currentIndex: 0,
              onDestinationSelected: (value) => selected = value,
              centerAction: AppCenterAction(
                label: 'Lemon',
                icon: Icons.eco_rounded,
                onPressed: () => lemonTapped = true,
              ),
            ),
          ),
        ),
      );

      expect(find.text('Home'), findsOneWidget);
      expect(find.text('Discover'), findsOneWidget);
      expect(find.text('Lemon'), findsOneWidget);
      expect(find.text('Messages'), findsOneWidget);
      expect(find.text('Profile'), findsOneWidget);

      await tester.tap(find.text('Messages'));
      expect(selected, 2);

      await tester.tap(find.byIcon(Icons.eco_rounded));
      expect(lemonTapped, isTrue);

      final itemSize = tester.getSize(
        find.ancestor(
          of: find.text('Home'),
          matching: find.byType(InkWell),
        ),
      );
      expect(itemSize.width, greaterThanOrEqualTo(48));
      expect(itemSize.height, greaterThanOrEqualTo(48));
    });

    testWidgets('works without a center action', (tester) async {
      await tester.pumpWidget(
        _testApp(
          SizedBox(
            width: 400,
            child: AppBottomNavigation(
              destinations: destinations,
              currentIndex: 1,
              onDestinationSelected: (_) {},
            ),
          ),
        ),
      );

      expect(find.byType(AppBottomNavigation), findsOneWidget);
      expect(find.text('Discover'), findsOneWidget);
    });
  });

  group('Shared page layout', () {
    testWidgets('AppScaffold renders body and caps width on wide screens', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(1000, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.dark,
          home: const AppScaffold(
            body:
                SizedBox(key: Key('probe'), width: double.infinity, height: 20),
          ),
        ),
      );

      expect(find.byKey(const Key('probe')), findsOneWidget);
      final width = tester.getSize(find.byKey(const Key('probe'))).width;
      expect(width, closeTo(536, 0.1));
    });

    testWidgets('AppScaffold uses narrower padding on small screens', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(320, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      await tester.pumpWidget(
        MaterialApp(
          theme: AppTheme.light,
          home: const AppScaffold(
            body:
                SizedBox(key: Key('probe'), width: double.infinity, height: 20),
          ),
        ),
      );

      final width = tester.getSize(find.byKey(const Key('probe'))).width;
      expect(width, closeTo(288, 0.1));
    });

    testWidgets('header, headline, and section header render content', (
      tester,
    ) async {
      var actionTapped = false;
      await tester.pumpWidget(
        _testApp(
          SizedBox(
            width: 360,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const AppBrandHeader(
                  trailing: AppStatusPill(label: 'New'),
                ),
                const AppTopBar(title: 'Incoming requests'),
                const SizedBox(height: 8),
                const AppHeadline(
                  eyebrow: 'For you',
                  title: 'Welcome back',
                  subtitle: 'Sign in to keep your connections alive.',
                ),
                const SizedBox(height: 8),
                AppSectionHeader(
                  title: 'Search results',
                  subtitle: '3 profiles',
                  actionLabel: 'See all',
                  onAction: () => actionTapped = true,
                ),
              ],
            ),
          ),
        ),
      );

      expect(find.text('LEMONLINK'), findsOneWidget);
      expect(find.text('New'), findsOneWidget);
      expect(find.text('Incoming requests'), findsOneWidget);
      expect(find.text('FOR YOU'), findsOneWidget);
      expect(find.text('Welcome back'), findsOneWidget);
      expect(find.text('Search results'), findsOneWidget);
      expect(find.text('3 profiles'), findsOneWidget);

      await tester.tap(find.text('See all'));
      expect(actionTapped, isTrue);
    });
  });
}
