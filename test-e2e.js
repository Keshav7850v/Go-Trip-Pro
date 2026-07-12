// End-to-end smoke test for the GoTrip API. Run with: node test-e2e.js
const BASE = 'http://localhost:4000';
let token = null;
let failures = 0;

async function api(path, opts = {}) {
	const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
	if (token) headers['Authorization'] = 'Bearer ' + token;
	const res = await fetch(BASE + path, { method: opts.method || 'GET', headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
	const text = await res.text();
	let data; try { data = JSON.parse(text); } catch (e) { data = text; }
	return { status: res.status, data };
}

function check(label, cond, extra) {
	if (cond) { console.log(`PASS  ${label}`); }
	else { console.log(`FAIL  ${label}`, extra !== undefined ? JSON.stringify(extra) : ''); failures++; }
}

async function run() {
	const email = `test${Date.now()}@example.com`;
	const password = 'Passw0rd!';

	// --- Signup + OTP verify ---
	const signup = await api('/api/auth/signup', { method: 'POST', body: { name: 'Test User', email, password, phone: '9999999999' } });
	check('signup returns pendingId + demo otp', signup.status === 201 && signup.data.pendingId && signup.data.demoInbox && signup.data.demoInbox.otp, signup.data);
	const pendingId = signup.data.pendingId;
	const otpCode = signup.data.demoInbox && signup.data.demoInbox.otp;

	const badOtp = await api('/api/auth/verify-otp', { method: 'POST', body: { pendingId, otp: '000000' } });
	check('wrong otp rejected', badOtp.status === 400, badOtp.data);

	const verify = await api('/api/auth/verify-otp', { method: 'POST', body: { pendingId, otp: otpCode } });
	check('verify-otp issues token + user', verify.status === 201 && verify.data.token && verify.data.user, verify.data);
	token = verify.data.token;

	// --- Login also works ---
	const login = await api('/api/auth/login', { method: 'POST', body: { email, password } });
	check('login issues token', login.status === 200 && login.data.token, login.data);
	token = login.data.token;

	// --- /me works with Bearer token (refresh persistence simulation) ---
	const me = await api('/api/auth/me');
	check('auth/me returns user with valid token', me.status === 200 && me.data.user && me.data.user.email === email, me.data);

	const meNoToken = token; token = null;
	const meFail = await api('/api/auth/me');
	check('auth/me rejects when no token', meFail.status === 401, meFail.data);
	token = meNoToken;

	// --- Search across all 5 types ---
	const flightSearch = await api('/api/search?' + new URLSearchParams({ type: 'flights', from: 'Delhi', to: 'Mumbai', departDate: '2026-08-01', adults: '2', children: '1', infants: '0', cabinClass: 'business' }));
	check('flight search returns results with cabin-adjusted price', flightSearch.status === 200 && flightSearch.data.results.length > 0 && flightSearch.data.results[0].cabinClass === 'business', flightSearch.data.results && flightSearch.data.results[0]);

	const hotelSearch = await api('/api/search?' + new URLSearchParams({ type: 'hotels', to: 'Goa', checkIn: '2026-08-10', checkOut: '2026-08-13', guests: '2', rooms: '1' }));
	check('hotel search returns results with nights computed', hotelSearch.status === 200 && hotelSearch.data.results.length > 0 && hotelSearch.data.results[0].nights === 3, hotelSearch.data.results && hotelSearch.data.results[0]);

	const pkgDest = await api('/api/packages/destinations');
	check('package destinations list has 12 entries', pkgDest.status === 200 && pkgDest.data.destinations.length === 12, pkgDest.data.destinations && pkgDest.data.destinations.length);

	const pkgSearch = await api('/api/search?' + new URLSearchParams({ type: 'packages', to: 'goa', duration: '5D/4N' }));
	check('package search returns a priced package', pkgSearch.status === 200 && pkgSearch.data.results.length === 1 && pkgSearch.data.results[0].durationCode === '5D/4N', pkgSearch.data.results);

	const trainSearch = await api('/api/search?' + new URLSearchParams({ type: 'trains', from: 'Delhi', to: 'Jaipur', journeyDate: '2026-08-05', trainClass: 'AC 2-Tier', travelers: '2' }));
	check('train search returns results', trainSearch.status === 200 && trainSearch.data.results.length > 0, trainSearch.data.results && trainSearch.data.results[0]);

	const busSearch = await api('/api/search?' + new URLSearchParams({ type: 'buses', from: 'Bangalore', to: 'Goa', journeyDate: '2026-08-05', travelers: '1' }));
	check('bus search returns results', busSearch.status === 200 && busSearch.data.results.length > 0, busSearch.data.results && busSearch.data.results[0]);

	const allSearches = { flights: flightSearch.data.results[0], hotels: hotelSearch.data.results[0], packages: pkgSearch.data.results[0], trains: trainSearch.data.results[0], buses: busSearch.data.results[0] };

	// --- Unified booking flow for every type: order -> mock-complete -> bookings POST ---
	const bookingIds = {};
	for (const type of ['flights', 'hotels', 'packages', 'trains', 'buses']) {
		const item = allSearches[type];
		const order = await api('/api/payments/order', { method: 'POST', body: { amount: item.price } });
		check(`[${type}] order created`, order.status === 201 && order.data.orderId, order.data);

		const preBooking = await api('/api/bookings', { method: 'POST', body: { type, itemName: item.name, amount: item.price, from: item.from, to: item.to, orderId: order.data.orderId, details: {} } });
		check(`[${type}] booking correctly rejected before payment (402)`, preBooking.status === 402, preBooking.data);

		const complete = await api('/api/payments/mock-complete', { method: 'POST', body: { orderId: order.data.orderId, method: 'card' } });
		check(`[${type}] mock payment completed`, complete.status === 200 && complete.data.status === 'success', complete.data);

		const details = { travelerName: 'Test User', travelerAge: 30, travelerGender: 'Male', travelerMobile: '9999999999', travelerEmail: email, travelerAddress: '123 Test Street', nationality: 'Indian', idProofType: 'Aadhaar', idNumber: 'ABCD1234', emergencyContact: 'Jane 8888888888', travelerCount: 2, specialRequests: 'Window seat', flightNo: item.flightNo, airlineName: item.airlineName, className: item.cabinClass || item.trainClass || item.className, seat: '12A', gate: item.gate, terminalDep: item.terminalDep, terminalArr: item.terminalArr, depTime: item.depTime, arrTime: item.arrTime, baggage: item.baggage, checkIn: item.checkIn, checkOut: item.checkOut, nights: item.nights, journeyDate: item.journeyDate, platform: item.platform, boardingPoint: item.boardingPoint, durationCode: item.durationCode };
		const booking = await api('/api/bookings', { method: 'POST', body: { type, itemName: item.name, amount: item.price, from: item.from, to: item.to, orderId: order.data.orderId, details } });
		check(`[${type}] booking confirmed after payment`, booking.status === 201 && booking.data.booking && booking.data.booking.pnr, booking.data);
		if (booking.data.booking) bookingIds[type] = booking.data.booking._id;
	}

	// --- Booking history ---
	const list = await api('/api/bookings');
	check('booking history contains all 5 new bookings', list.status === 200 && list.data.bookings.length >= 5, list.data.bookings && list.data.bookings.length);

	// --- Ticket PDF generation (Authorization header) ---
	for (const type of Object.keys(bookingIds)) {
		const res = await fetch(`${BASE}/api/bookings/${bookingIds[type]}/ticket.pdf`, { headers: { Authorization: 'Bearer ' + token } });
		const buf = Buffer.from(await res.arrayBuffer());
		const isPdf = buf.slice(0, 4).toString() === '%PDF';
		check(`[${type}] ticket.pdf via Authorization header is a valid PDF`, res.status === 200 && isPdf && buf.length > 500, { status: res.status, len: buf.length, head: buf.slice(0, 8).toString() });
	}

	// --- Ticket PDF generation (query token fallback, no header) -- this is the bug that was reported ---
	const firstType = Object.keys(bookingIds)[0];
	const resNoHeader = await fetch(`${BASE}/api/bookings/${bookingIds[firstType]}/ticket.pdf?token=${encodeURIComponent(token)}`);
	const bufNoHeader = Buffer.from(await resNoHeader.arrayBuffer());
	check('ticket.pdf works via ?token= query fallback (no Authorization header)', resNoHeader.status === 200 && bufNoHeader.slice(0, 4).toString() === '%PDF', { status: resNoHeader.status });

	const resNoAuthAtAll = await fetch(`${BASE}/api/bookings/${bookingIds[firstType]}/ticket.pdf`);
	const dataNoAuth = await resNoAuthAtAll.json().catch(() => ({}));
	check('ticket.pdf rejects with no token at all', resNoAuthAtAll.status === 401 && dataNoAuth.error === 'Please log in.', dataNoAuth);

	// --- Wishlist ---
	const wishAdd = await api('/api/wishlist', { method: 'POST', body: { itemName: allSearches.hotels.name, type: 'hotels', price: allSearches.hotels.price, meta: allSearches.hotels.meta } });
	check('wishlist add', wishAdd.status === 200 && wishAdd.data.wishlist.length === 1, wishAdd.data);
	const wishList = await api('/api/wishlist');
	check('wishlist list has 1 item', wishList.status === 200 && wishList.data.wishlist.length === 1, wishList.data);

	// --- Reviews ---
	const review = await api('/api/reviews', { method: 'POST', body: { itemName: allSearches.hotels.name, rating: 5, comment: 'Great stay!' } });
	check('review created', review.status === 201, review.data);

	// --- Profile update persists ---
	const profileUpdate = await api('/api/profile', { method: 'PUT', body: { name: 'Updated Name', phone: '8888888888' } });
	check('profile update', profileUpdate.status === 200 && profileUpdate.data.user.name === 'Updated Name', profileUpdate.data);

	// --- Wallet ---
	const wallet = await api('/api/wallet');
	check('wallet has starting balance', wallet.status === 200 && typeof wallet.data.balance === 'number', wallet.data);
	const topup = await api('/api/wallet/topup', { method: 'POST', body: { amount: 1000 } });
	check('wallet topup increases balance', topup.status === 200 && topup.data.balance === wallet.data.balance + 1000, topup.data);

	// --- Coupon / fare breakdown ---
	const fare = await api('/api/payments/fare-breakdown', { method: 'POST', body: { amount: 10000, couponCode: 'GOTRIP10' } });
	check('fare breakdown applies coupon discount', fare.status === 200 && fare.data.discount > 0, fare.data);

	// --- Notifications ---
	const notifs = await api('/api/notifications');
	check('notifications list non-empty (includes booking confirmations)', notifs.status === 200 && notifs.data.notifications.length > 0, notifs.data.notifications && notifs.data.notifications.length);

	// --- Assistant ---
	const assistant = await api('/api/assistant', { method: 'POST', body: { message: 'What is your cancellation policy?' } });
	check('assistant replies', assistant.status === 200 && !!assistant.data.reply, assistant.data);

	console.log('\n' + (failures === 0 ? 'ALL TESTS PASSED' : `${failures} TEST(S) FAILED`));
	process.exit(failures === 0 ? 0 : 1);
}

run().catch((e) => { console.error('TEST SCRIPT ERROR', e); process.exit(1); });
