// Regression tests for the web destination dropdown bug (Prototype 12).
//
// Bug: on the web showcase build, clicking "Where are you going?" on Offer a
// Ride opened the suggestion list, but it vanished on mouse release, and no
// destination (e.g. NorthPark Center) could be picked. Two causes:
//   1. HomeScreen wrapped its ScrollView in TouchableWithoutFeedback with
//      onPress={Keyboard.dismiss}. On react-native-web that onPress is the
//      DOM `click` event, which bubbles up from the <input>, so every click
//      into a field blurred it again on release (SignInScreen did the same).
//   2. Pressing the mouse on a suggestion row focused that row, which blurred
//      the input and unmounted the list before the row's click arrived.
//
// Runs in the "web" Jest project (jest-expo/web: react-native-web + jsdom),
// so the real react-native-web event handling and the .web.js files are
// used. jsdom doesn't move focus on mousedown the way a browser does, so
// `browserClick` below does that step itself: mousedown, then (unless the
// page cancelled it) focus the clicked focusable element, then mouseup and
// click. Each case renders the real RideForm inside the same wrapper and
// ScrollView HomeScreen uses.

import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ScrollView, TouchableWithoutFeedback, Keyboard } from 'react-native';
import KeyboardDismissArea from '../components/KeyboardDismissArea';
import SearchableSelect from '../components/SearchableSelect';
import RideForm from '../screens/RideForm';

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  hasServicesEnabledAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

jest.mock('@react-native-vector-icons/ionicons', () => {
  const { Text: MockText } = require('react-native');
  return { __esModule: true, default: ({ name }) => <MockText testID={`icon-${name}`} /> };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container;
let root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function mount(element) {
  act(() => root.render(element));
}

// What a browser does for one mouse click on `target`.
function browserClick(target) {
  const init = { bubbles: true, cancelable: true, button: 0, view: window };
  act(() => {
    const proceed = target.dispatchEvent(new MouseEvent('mousedown', init));
    if (proceed) {
      const focusable = target.closest('input, textarea, button, [tabindex]');
      if (focusable) {
        focusable.focus();
      } else {
        document.activeElement?.blur();
      }
    }
  });
  act(() => {
    target.dispatchEvent(new MouseEvent('mouseup', init));
    target.dispatchEvent(new MouseEvent('click', init));
  });
}

const input = (name) => container.querySelector(`input[aria-label="${name}"]`);
const option = (name) =>
  [...container.querySelectorAll('[role="button"]')].find(
    (el) => el.getAttribute('aria-label') === name
  ) || null;

const DESTINATION = 'Where are you going?';
const MAP_FIELD = 'Destination on map (optional)';

// App.js normally owns these values; this keeps the ones the Route section
// uses in state so selections show up in the fields.
function OfferRideForm({ Wrapper = KeyboardDismissArea, onSetDestination = () => {} }) {
  const [destinationInput, setDestinationInput] = useState('');
  const [destinationPointInput, setDestinationPointInput] = useState(null);
  return (
    <Wrapper>
      <ScrollView keyboardShouldPersistTaps="handled">
        <RideForm
          currentUser={{ name: 'Test Driver' }}
          editingRideId={null}
          editingDriver={null}
          destinationInput={destinationInput}
          setDestinationInput={(text) => {
            onSetDestination(text);
            setDestinationInput(text);
          }}
          pickupInput={null}
          setPickupInput={() => {}}
          destinationPointInput={destinationPointInput}
          setDestinationPointInput={setDestinationPointInput}
          departureAtInput={null}
          departurePickerMode={null}
          setDeparturePickerMode={() => {}}
          departurePickerMinimumDate={new Date(0)}
          handleToggleDeparturePicker={() => {}}
          handleDeparturePicked={() => {}}
          seatsInput="1"
          setSeatsInput={() => {}}
          formError=""
          isSubmittingDriver={false}
          handleSaveDriver={() => {}}
          resetForm={() => {}}
          rideConfirmation={null}
          handleEditPostedRide={() => {}}
          handleFinishPostedRide={() => {}}
        />
      </ScrollView>
    </Wrapper>
  );
}

describe('web: Offer a Ride destination dropdown', () => {
  test('DD-1: the list stays open after clicking the destination field', () => {
    mount(<OfferRideForm />);
    browserClick(input(DESTINATION));

    expect(document.activeElement).toBe(input(DESTINATION));
    expect(option('NorthPark Center')).not.toBeNull();
  });

  test('DD-2: clicking NorthPark Center fills the field and closes the list', () => {
    const onSetDestination = jest.fn();
    mount(<OfferRideForm onSetDestination={onSetDestination} />);
    browserClick(input(DESTINATION));
    browserClick(option('NorthPark Center'));

    expect(onSetDestination).toHaveBeenLastCalledWith('NorthPark Center');
    expect(input(DESTINATION).value).toBe('NorthPark Center');
    expect(option('Dallas Love Field')).toBeNull();
    // Picking a preset also maps it, as on iOS and Android.
    expect(input(MAP_FIELD).value).toBe('NorthPark Center');
  });

  test('DD-3: a click inside a suggestion row does not blur the input before the click lands', () => {
    mount(<OfferRideForm />);
    browserClick(input(DESTINATION));
    // Clicking the row's label text, not the row itself.
    const text = [...option('Downtown Dallas').querySelectorAll('div')].find(
      (el) => el.textContent === 'Downtown Dallas'
    );
    browserClick(text);

    expect(input(DESTINATION).value).toBe('Downtown Dallas');
  });

  test('DD-4: clicking outside closes the list without changing the value', () => {
    mount(<OfferRideForm />);
    browserClick(input(DESTINATION));
    browserClick(container.querySelector('[role="heading"]') || container.firstChild);

    expect(option('NorthPark Center')).toBeNull();
    expect(input(DESTINATION).value).toBe('');
  });

  test('DD-5: the map destination dropdown can also be picked from', () => {
    mount(<OfferRideForm />);
    browserClick(input(MAP_FIELD));
    expect(option('None')).not.toBeNull();
    browserClick(option('DFW International Airport'));

    expect(input(MAP_FIELD).value).toBe('DFW International Airport');
    // The map field doesn't overwrite typed text, but fills an empty destination.
    expect(input(DESTINATION).value).toBe('DFW International Airport');
  });

  test('DD-6: typing then clicking a filtered option works', () => {
    mount(<OfferRideForm />);
    browserClick(input(DESTINATION));
    act(() => {
      const el = input(DESTINATION);
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setValue.call(el, 'north');
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(option('Downtown Dallas')).toBeNull();
    browserClick(option('NorthPark Center'));

    expect(input(DESTINATION).value).toBe('NorthPark Center');
  });
});

describe('web: why the old wrapper broke it', () => {
  // Guards the root cause: with the old TouchableWithoutFeedback wrapper the
  // field loses focus on release. If react-native-web ever changes this,
  // this test will say so and the web no-op wrapper can be reconsidered.
  test('DD-7: TouchableWithoutFeedback + Keyboard.dismiss blurs a clicked field on react-native-web', () => {
    const OldWrapper = ({ children }) => (
      <TouchableWithoutFeedback onPress={Keyboard.dismiss}>{children}</TouchableWithoutFeedback>
    );
    mount(<OfferRideForm Wrapper={OldWrapper} />);
    browserClick(input(DESTINATION));

    expect(document.activeElement).not.toBe(input(DESTINATION));
    expect(option('NorthPark Center')).toBeNull();
  });

  test('DD-8: KeyboardDismissArea adds nothing on web', () => {
    mount(
      <KeyboardDismissArea>
        <ScrollView testID="content" />
      </KeyboardDismissArea>
    );
    const scroll = container.querySelector('[data-testid="content"]');
    expect(scroll.getAttribute('tabindex')).toBeNull();
  });

  test('DD-9: a bare SearchableSelect keeps focus through a mousedown on its list', () => {
    const onSelect = jest.fn();
    mount(
      <SearchableSelect
        label="Pick"
        value=""
        options={[{ key: 'a', label: 'Alpha' }]}
        onSelect={onSelect}
        onClear={() => {}}
      />
    );
    browserClick(input('Pick'));
    browserClick(option('Alpha'));

    expect(onSelect).toHaveBeenCalledWith({ key: 'a', label: 'Alpha' });
  });
});
