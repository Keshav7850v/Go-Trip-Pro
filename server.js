const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const mongo = require('./lib/mongo');
const auth = require('./lib/auth');
const otp = require('./lib/otp');
const razorpay = require('./lib/razorpay');
const pdfTicket = require('./lib/pdfTicket');
const inventory = require('./lib/inventory');
const ledger = require('./lib/ledger');
const pricing = require('./lib/pricing');

const PORT = process.env.PORT || 4000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
	'.html': 'text/html; charset=utf-8',
	'.css': 'text/css',
	'.js': 'application/javascript',
	'.json': 'application/json',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.svg': 'image/svg+xml',
	'.ico': 'image/x-icon'
};

const BOOKING_STAGES = ['Payment received', 'Booking confirmed', 'Ticket issued', 'Ready for your trip'];
const STAGE_INTERVAL_SEC = 8;
const PENDING_RESOLVE_SEC = 6;

const WEATHER_DEMO = {
	goa: 'Sunny, 31\u00b0C, light sea breeze', manali: 'Cold, 8\u00b0C, light snow possible', kerala: 'Humid, 29\u00b0C, monsoon showers likely',
	dubai: 'Hot & dry, 38\u00b0C, clear skies', jaipur: 'Warm, 34\u00b0C, dry desert climate', delhi: '32\u00b0C, hazy skies',
	mumbai: '30\u00b0C, humid coastal air', bengaluru: '26\u00b0C, pleasant', bangalore: '26\u00b0C, pleasant'
};
const ATTRACTIONS_DEMO = {
	goa: ['Baga Beach', 'Fort Aguada', 'Dudhsagar Falls'], manali: ['Solang Valley', 'Hadimba Temple', 'Rohtang Pass'],
	kerala: ['Alleppey Backwaters', 'Munnar Tea Gardens', 'Fort Kochi'], dubai: ['Burj Khalifa', 'Dubai Mall', 'Palm Jumeirah'],
	jaipur: ['Amber Fort', 'Hawa Mahal', 'City Palace'], delhi: ['India Gate', 'Red Fort', 'Qutub Minar'],
	mumbai: ['Gateway of India', 'Marine Drive', 'Elephanta Caves'], bengaluru: ['Lalbagh', 'Bangalore Palace', 'Cubbon Park'],
	bangalore: ['Lalbagh', 'Bangalore Palace', 'Cubbon Park']
};

function send(res, status, body, headers = {}) {
	res.writeHead(status, Object.assign({ 'Content-Type': 'application/json' }, headers));
	res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

function readBody(req) {
	return new Promise((resolve, reject) => {
		let data = '';
		req.on('data', (chunk) => {
			data += chunk;
			if (data.length > 8e6) req.destroy();
		});
		req.on('end', () => {
			if (!data) return resolve({});
			try {
				resolve(JSON.parse(data));
			} catch (e) {
				reject(e);
			}
		});
		req.on('error', reject);
	});
}

function ensureUserExtras(user) {
	if (!user) return user;
	const updates = {};
	if (typeof user.wallet !== 'number') updates.wallet = 1500;
	if (typeof user.points !== 'number') updates.points = 320;
	if (!('avatar' in user)) updates.avatar = null;
	if (Object.keys(updates).length) {
		return mongo.collection('users').updateOne({ _id: user._id }, updates);
	}
	return user;
}

function sanitizeUser(user) {
	if (!user) return null;
	return {
		id: user._id,
		name: user.name,
		email: user.email,
		phone: user.phone || '',
		emailVerified: !!user.emailVerified,
		createdAt: user.createdAt,
		avatar: user.avatar || null,
		wallet: typeof user.wallet === 'number' ? user.wallet : 1500,
		points: typeof user.points === 'number' ? user.points : 320
	};
}

function getUserFromReq(req) {
	const authHeader = req.headers['authorization'] || '';
	let token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
	if (!token) {
		// Fallback: allow ?token=... for plain <a>/window.open downloads (e.g. PDF tickets)
		// that cannot attach an Authorization header.
		try {
			const parsed = url.parse(req.url, true);
			if (parsed.query && typeof parsed.query.token === 'string') token = parsed.query.token;
		} catch (e) { /* ignore */ }
	}
	const payload = auth.verify(token);
	if (!payload) return null;
	const user = mongo.collection('users').findOne({ _id: payload.sub });
	return ensureUserExtras(user);
}

function computeLiveStatus(booking) {
	const elapsedSec = (Date.now() - new Date(booking.createdAt).getTime()) / 1000;
	const idx = Math.min(BOOKING_STAGES.length - 1, Math.floor(elapsedSec / STAGE_INTERVAL_SEC));
	return {
		status: BOOKING_STAGES[idx],
		stageIndex: idx,
		totalStages: BOOKING_STAGES.length,
		stages: BOOKING_STAGES
	};
}

function generatePnr() {
	return require('crypto').randomBytes(4).toString('hex').toUpperCase();
}

function reviewSummary(itemName) {
	const reviews = mongo.collection('reviews').find({ itemName });
	if (!reviews.length) return { count: 0, average: null };
	const total = reviews.reduce((sum, r) => sum + Number(r.rating || 0), 0);
	return { count: reviews.length, average: Math.round((total / reviews.length) * 10) / 10 };
}

function seedNotifications(userId) {
	const col = mongo.collection('notifications');
	if (col.count({ userId })) return;
	const now = new Date();
	const demo = [
		{ title: 'Welcome to GoTrip!', body: 'Complete your profile to unlock personalized deals.', kind: 'info' },
		{ title: 'Price drop alert', body: 'Flights to Goa are now cheaper by up to 12%.', kind: 'deal' },
		{ title: 'Security tip', body: 'Never share your OTP with anyone, including GoTrip support.', kind: 'security' }
	];
	demo.forEach((n, i) => col.insertOne(Object.assign({ userId, read: false, createdAt: new Date(now.getTime() - i * 3600 * 1000).toISOString() }, n)));
}

function serveStatic(req, res, pathname) {
	const safePath = path.normalize(pathname).replace(/^\.\.[/\\]/, '');
	let filePath = path.join(PUBLIC_DIR, safePath === '/' ? 'index.html' : safePath);
	if (!filePath.startsWith(PUBLIC_DIR)) return send(res, 403, { error: 'Forbidden' });
	fs.readFile(filePath, (err, content) => {
		if (err) {
			fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (err2, indexContent) => {
				if (err2) return send(res, 404, { error: 'Not found' });
				res.writeHead(200, { 'Content-Type': MIME['.html'] });
				res.end(indexContent);
			});
			return;
		}
		const ext = path.extname(filePath);
		res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
		res.end(content);
	});
}

const server = http.createServer(async (req, res) => {
	const parsed = url.parse(req.url, true);
	const pathname = parsed.pathname;

	try {
		// ---------- Health ----------
		if (pathname === '/api/health' && req.method === 'GET') {
			return send(res, 200, { ok: true, time: new Date().toISOString() });
		}

		// ---------- Auth: signup -> email OTP -> verify ----------
		if (pathname === '/api/auth/signup' && req.method === 'POST') {
			const body = await readBody(req);
			const { name, email, password, phone } = body;
			if (!name || !email || !password) return send(res, 400, { error: 'Name, email and password are required.' });
			const users = mongo.collection('users');
			if (users.findOne({ email: String(email).toLowerCase() })) {
				return send(res, 409, { error: 'An account with this email already exists.' });
			}
			const pendingSignups = mongo.collection('pendingSignups');
			const existingPending = pendingSignups.findOne({ email: String(email).toLowerCase() });
			if (existingPending) pendingSignups.deleteOne({ _id: existingPending._id });

			const { salt, hash } = auth.hashPassword(password);
			const code = otp.generateOtp();
			const pending = pendingSignups.insertOne({
				name,
				email: String(email).toLowerCase(),
				phone: phone || '',
				salt,
				hash,
				otpCode: code,
				otpExpiresAt: otp.otpExpiryTimestamp(),
				createdAt: new Date().toISOString()
			});
			return send(res, 201, {
				pendingId: pending._id,
				message: 'We sent a 6-digit verification code to your email.',
				demoInbox: {
					note: 'This sandbox has no internet/email access, so the OTP is shown here directly instead of being emailed for real.',
					to: email,
					otp: code
				}
			});
		}

		if (pathname === '/api/auth/resend-otp' && req.method === 'POST') {
			const body = await readBody(req);
			const { pendingId } = body;
			const pendingSignups = mongo.collection('pendingSignups');
			const pending = pendingSignups.findOne({ _id: pendingId });
			if (!pending) return send(res, 404, { error: 'Signup request not found or already verified.' });
			const code = otp.generateOtp();
			pendingSignups.updateOne({ _id: pendingId }, { otpCode: code, otpExpiresAt: otp.otpExpiryTimestamp() });
			return send(res, 200, {
				pendingId,
				demoInbox: { note: 'Demo inbox (no real email sent).', to: pending.email, otp: code }
			});
		}

		if (pathname === '/api/auth/verify-otp' && req.method === 'POST') {
			const body = await readBody(req);
			const { pendingId, otp: code } = body;
			if (!pendingId || !code) return send(res, 400, { error: 'Missing verification code.' });
			const pendingSignups = mongo.collection('pendingSignups');
			const pending = pendingSignups.findOne({ _id: pendingId });
			if (!pending) return send(res, 404, { error: 'Signup request not found. Please sign up again.' });
			if (otp.isOtpExpired(pending.otpExpiresAt)) return send(res, 410, { error: 'This code has expired. Please request a new one.' });
			if (String(code) !== String(pending.otpCode)) return send(res, 401, { error: 'Incorrect verification code.' });

			const users = mongo.collection('users');
			const user = users.insertOne({
				name: pending.name,
				email: pending.email,
				phone: pending.phone || '',
				salt: pending.salt,
				hash: pending.hash,
				emailVerified: true,
				avatar: null,
				wallet: 1500,
				points: 320,
				createdAt: new Date().toISOString()
			});
			pendingSignups.deleteOne({ _id: pendingId });
			const token = auth.sign({ sub: user._id, email: user.email });
			return send(res, 201, { token, user: sanitizeUser(user) });
		}

		if (pathname === '/api/auth/login' && req.method === 'POST') {
			const body = await readBody(req);
			const { email, password } = body;
			if (!email || !password) return send(res, 400, { error: 'Email and password are required.' });
			const user = mongo.collection('users').findOne({ email: String(email).toLowerCase() });
			if (!user || !auth.verifyPassword(password, user.salt, user.hash)) {
				return send(res, 401, { error: 'Invalid email or password.' });
			}
			const token = auth.sign({ sub: user._id, email: user.email });
			return send(res, 200, { token, user: sanitizeUser(ensureUserExtras(user)) });
		}

		if (pathname === '/api/auth/me' && req.method === 'GET') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Not authenticated.' });
			return send(res, 200, { user: sanitizeUser(user) });
		}

		// ---------- Profile ----------
		if (pathname === '/api/profile' && req.method === 'PUT') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			const body = await readBody(req);
			const updates = {};
			if (typeof body.name === 'string' && body.name.trim()) updates.name = body.name.trim();
			if (typeof body.phone === 'string') updates.phone = body.phone.trim();
			if (typeof body.avatar === 'string' || body.avatar === null) updates.avatar = body.avatar;
			const updated = mongo.collection('users').updateOne({ _id: user._id }, updates);
			return send(res, 200, { user: sanitizeUser(updated) });
		}

		if (pathname === '/api/security/change-password' && req.method === 'POST') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			const body = await readBody(req);
			const { currentPassword, newPassword } = body;
			if (!currentPassword || !newPassword) return send(res, 400, { error: 'Current and new password are required.' });
			if (!auth.verifyPassword(currentPassword, user.salt, user.hash)) return send(res, 401, { error: 'Current password is incorrect.' });
			if (String(newPassword).length < 6) return send(res, 400, { error: 'New password must be at least 6 characters.' });
			const { salt, hash } = auth.hashPassword(newPassword);
			mongo.collection('users').updateOne({ _id: user._id }, { salt, hash });
			return send(res, 200, { updated: true });
		}

		// ---------- Saved travellers ----------
		if (pathname === '/api/travelers' && req.method === 'GET') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			return send(res, 200, { travelers: mongo.collection('travelers').find({ userId: user._id }) });
		}
		if (pathname === '/api/travelers' && req.method === 'POST') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			const body = await readBody(req);
			const { name, age, gender, docType, docNumber } = body;
			if (!name) return send(res, 400, { error: 'Traveller name is required.' });
			const traveler = mongo.collection('travelers').insertOne({
				userId: user._id, name, age: age || null, gender: gender || '', docType: docType || 'None',
				docNumber: docNumber || '', createdAt: new Date().toISOString()
			});
			return send(res, 201, { traveler });
		}
		const travelerMatch = pathname.match(/^\/api\/travelers\/([a-f0-9]+)$/);
		if (travelerMatch && req.method === 'PUT') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			const existing = mongo.collection('travelers').findOne({ _id: travelerMatch[1], userId: user._id });
			if (!existing) return send(res, 404, { error: 'Traveller not found.' });
			const body = await readBody(req);
			const updated = mongo.collection('travelers').updateOne({ _id: travelerMatch[1] }, {
				name: body.name || existing.name, age: body.age !== undefined ? body.age : existing.age,
				gender: body.gender !== undefined ? body.gender : existing.gender,
				docType: body.docType || existing.docType, docNumber: body.docNumber !== undefined ? body.docNumber : existing.docNumber
			});
			return send(res, 200, { traveler: updated });
		}
		if (travelerMatch && req.method === 'DELETE') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			const existing = mongo.collection('travelers').findOne({ _id: travelerMatch[1], userId: user._id });
			if (!existing) return send(res, 404, { error: 'Traveller not found.' });
			mongo.collection('travelers').deleteOne({ _id: travelerMatch[1] });
			return send(res, 200, { deleted: true });
		}

		// ---------- Notifications ----------
		if (pathname === '/api/notifications' && req.method === 'GET') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			seedNotifications(user._id);
			const items = mongo.collection('notifications').find({ userId: user._id }).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
			return send(res, 200, { notifications: items });
		}
		const notifReadMatch = pathname.match(/^\/api\/notifications\/([a-f0-9]+)\/read$/);
		if (notifReadMatch && req.method === 'POST') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			const updated = mongo.collection('notifications').updateOne({ _id: notifReadMatch[1], userId: user._id }, { read: true });
			return send(res, 200, { notification: updated });
		}

		// ---------- Wallet, points & coupons ----------
		if (pathname === '/api/wallet' && req.method === 'GET') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			return send(res, 200, { wallet: user.wallet, points: user.points, pointsValue: pricing.POINT_VALUE });
		}
		if (pathname === '/api/wallet/topup' && req.method === 'POST') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			const body = await readBody(req);
			const amount = Math.max(0, Number(body.amount) || 0);
			if (!amount) return send(res, 400, { error: 'A valid amount is required.' });
			const updated = mongo.collection('users').updateOne({ _id: user._id }, { wallet: user.wallet + amount });
			return send(res, 200, { wallet: updated.wallet });
		}
		if (pathname === '/api/coupons' && req.method === 'GET') {
			const list = Object.keys(pricing.COUPONS).map((code) => Object.assign({ code }, pricing.COUPONS[code]));
			return send(res, 200, { coupons: list });
		}
		if (pathname === '/api/payments/apply-coupon' && req.method === 'POST') {
			const body = await readBody(req);
			return send(res, 200, pricing.evaluateCoupon(body.code, Number(body.amount) || 0));
		}
		if (pathname === '/api/payments/apply-giftcard' && req.method === 'POST') {
			const body = await readBody(req);
			return send(res, 200, pricing.evaluateGiftCard(body.code, Number(body.amount) || 0));
		}
		if (pathname === '/api/payments/emi-plans' && req.method === 'GET') {
			const amount = Number(parsed.query.amount) || 0;
			return send(res, 200, { plans: pricing.emiPlans(amount) });
		}
		if (pathname === '/api/payments/fare-breakdown' && req.method === 'POST') {
			const user = getUserFromReq(req);
			const body = await readBody(req);
			const redeemPoints = user ? Math.min(Number(body.redeemPoints) || 0, user.points) : 0;
			const breakdown = pricing.computeBreakdown(body.baseFare, {
				insurance: !!body.insurance, couponCode: body.couponCode, giftCardCode: body.giftCardCode, redeemPoints
			});
			return send(res, 200, breakdown);
		}

		// ---------- Newsletter ----------
		if (pathname === '/api/newsletter' && req.method === 'POST') {
			const body = await readBody(req);
			if (!body.email) return send(res, 400, { error: 'Email is required.' });
			const col = mongo.collection('newsletter');
			if (!col.findOne({ email: String(body.email).toLowerCase() })) {
				col.insertOne({ email: String(body.email).toLowerCase(), createdAt: new Date().toISOString() });
			}
			return send(res, 201, { subscribed: true });
		}

		// ---------- Airlines (for filters) ----------
		if (pathname === '/api/airlines' && req.method === 'GET') {
			return send(res, 200, { airlines: inventory.listAirlines() });
		}

		// ---------- Holiday package destinations & durations ----------
		if (pathname === '/api/packages/destinations' && req.method === 'GET') {
			return send(res, 200, {
				destinations: inventory.listPackageDestinations(),
				durations: inventory.listPackageDurations()
			});
		}

		// ---------- Search & filters ----------
		if (pathname === '/api/search' && req.method === 'GET') {
			const q = parsed.query;
			const { type = 'flights', from = '', to = '' } = q;
			if (String(type) === 'packages') {
				const pkgResults = inventory
					.searchPackages(String(to || from), q.duration ? String(q.duration) : undefined)
					.map((r) => Object.assign({}, r, { reviews: reviewSummary(r.name) }));
				return send(res, 200, { type, from, to, results: pkgResults });
			}
			const results = inventory
				.search(String(type), String(from), String(to), {
					minPrice: q.minPrice, maxPrice: q.maxPrice, maxStops: q.maxStops, minRating: q.minRating, sort: q.sort,
					airlines: q.airlines, refundableOnly: q.refundableOnly, depWindow: q.depWindow, amenities: q.amenities,
					maxDuration: q.maxDuration, location: q.location,
					cabinClass: q.cabinClass, adults: q.adults, children: q.children, infants: q.infants,
					departDate: q.departDate, returnDate: q.returnDate,
					checkIn: q.checkIn, checkOut: q.checkOut, guests: q.guests, rooms: q.rooms,
					journeyDate: q.journeyDate, travelers: q.travelers, trainClass: q.trainClass
				})
				.map((r) => Object.assign({}, r, { reviews: reviewSummary(r.name) }));
			return send(res, 200, { type, from, to, results });
		}

		// ---------- Reviews & ratings ----------
		if (pathname === '/api/reviews' && req.method === 'GET') {
			const itemName = String(parsed.query.itemName || '');
			if (!itemName) return send(res, 400, { error: 'itemName is required.' });
			const reviews = mongo
				.collection('reviews')
				.find({ itemName })
				.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
			return send(res, 200, { itemName, summary: reviewSummary(itemName), reviews });
		}

		if (pathname === '/api/reviews' && req.method === 'POST') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in to leave a review.' });
			const body = await readBody(req);
			const { itemName, rating, comment, imageUrl } = body;
			if (!itemName || !rating) return send(res, 400, { error: 'itemName and rating are required.' });
			const clampedRating = Math.max(1, Math.min(5, Math.round(Number(rating))));
			const review = mongo.collection('reviews').insertOne({
				itemName,
				rating: clampedRating,
				comment: comment || '',
				imageUrl: imageUrl || null,
				userId: user._id,
				userName: user.name,
				createdAt: new Date().toISOString()
			});
			return send(res, 201, { review, summary: reviewSummary(itemName) });
		}

		const reviewMatch = pathname.match(/^\/api\/reviews\/([a-f0-9]+)$/);
		if (reviewMatch && req.method === 'PUT') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			const existing = mongo.collection('reviews').findOne({ _id: reviewMatch[1] });
			if (!existing) return send(res, 404, { error: 'Review not found.' });
			if (existing.userId !== user._id) return send(res, 403, { error: 'You can only edit your own reviews.' });
			const body = await readBody(req);
			const updates = {};
			if (body.rating) updates.rating = Math.max(1, Math.min(5, Math.round(Number(body.rating))));
			if (typeof body.comment === 'string') updates.comment = body.comment;
			if (typeof body.imageUrl === 'string' || body.imageUrl === null) updates.imageUrl = body.imageUrl;
			updates.editedAt = new Date().toISOString();
			const review = mongo.collection('reviews').updateOne({ _id: reviewMatch[1] }, updates);
			return send(res, 200, { review, summary: reviewSummary(existing.itemName) });
		}
		if (reviewMatch && req.method === 'DELETE') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			const existing = mongo.collection('reviews').findOne({ _id: reviewMatch[1] });
			if (!existing) return send(res, 404, { error: 'Review not found.' });
			if (existing.userId !== user._id) return send(res, 403, { error: 'You can only delete your own reviews.' });
			mongo.collection('reviews').deleteOne({ _id: reviewMatch[1] });
			return send(res, 200, { deleted: true, summary: reviewSummary(existing.itemName) });
		}

		// ---------- Wishlist ----------
		if (pathname === '/api/wishlist' && req.method === 'GET') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in to view your wishlist.' });
			const items = mongo.collection('wishlist').find({ userId: user._id });
			return send(res, 200, { wishlist: items });
		}

		if (pathname === '/api/wishlist' && req.method === 'POST') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in to use your wishlist.' });
			const body = await readBody(req);
			const { itemName, type, price } = body;
			if (!itemName) return send(res, 400, { error: 'itemName is required.' });
			const wishlist = mongo.collection('wishlist');
			const existing = wishlist.findOne({ userId: user._id, itemName });
			if (existing) {
				wishlist.deleteOne({ _id: existing._id });
				return send(res, 200, { removed: true, wishlist: wishlist.find({ userId: user._id }) });
			}
			wishlist.insertOne({ userId: user._id, itemName, type: type || 'flights', price: price || null, createdAt: new Date().toISOString() });
			return send(res, 201, { added: true, wishlist: wishlist.find({ userId: user._id }) });
		}

		// ---------- Razorpay-shaped payment simulation ----------
		if (pathname === '/api/payments/order' && req.method === 'POST') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in to pay.' });
			const body = await readBody(req);
			const { amount } = body;
			if (!amount || Number(amount) <= 0) return send(res, 400, { error: 'A valid amount is required.' });
			const orderId = razorpay.createOrderId();
			mongo.collection('orders').insertOne({
				orderId,
				userId: user._id,
				amount: Number(amount),
				currency: 'INR',
				status: 'created',
				createdAt: new Date().toISOString()
			});
			return send(res, 201, { orderId, amount: Number(amount), currency: 'INR', keyId: razorpay.KEY_ID });
		}

		if (pathname === '/api/payments/mock-complete' && req.method === 'POST') {
			// Simulates the Razorpay Checkout widget completing a (test) payment.
			// `outcome` lets the demo UI showcase success / failed / pending states.
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in to pay.' });
			const body = await readBody(req);
			const { orderId, outcome } = body;
			const orders = mongo.collection('orders');
			const order = orders.findOne({ orderId, userId: user._id });
			if (!order) return send(res, 404, { error: 'Order not found.' });

			if (outcome === 'fail') {
				orders.updateOne({ orderId }, { status: 'failed' });
				return send(res, 200, { outcome: 'failed', orderId, message: 'Your bank declined this transaction. Please try another payment method.' });
			}
			if (outcome === 'pending') {
				orders.updateOne({ orderId }, { status: 'pending', pendingSince: new Date().toISOString() });
				return send(res, 200, { outcome: 'pending', orderId, resolveInSec: PENDING_RESOLVE_SEC });
			}
			const paymentId = razorpay.createPaymentId();
			const signature = razorpay.signOrderPayment(orderId, paymentId);
			return send(res, 200, { outcome: 'success', orderId, paymentId, signature });
		}

		const pendingStatusMatch = pathname.match(/^\/api\/payments\/([A-Za-z0-9_]+)\/pending-status$/);
		if (pendingStatusMatch && req.method === 'GET') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			const order = mongo.collection('orders').findOne({ orderId: pendingStatusMatch[1], userId: user._id });
			if (!order) return send(res, 404, { error: 'Order not found.' });
			const elapsed = order.pendingSince ? (Date.now() - new Date(order.pendingSince).getTime()) / 1000 : 999;
			if (order.status === 'pending' && elapsed >= PENDING_RESOLVE_SEC) {
				const paymentId = razorpay.createPaymentId();
				const signature = razorpay.signOrderPayment(order.orderId, paymentId);
				return send(res, 200, { outcome: 'success', orderId: order.orderId, paymentId, signature });
			}
			return send(res, 200, { outcome: order.status === 'pending' ? 'pending' : order.status, orderId: order.orderId, secondsLeft: Math.max(0, Math.ceil(PENDING_RESOLVE_SEC - elapsed)) });
		}

		if (pathname === '/api/payments/verify' && req.method === 'POST') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in to pay.' });
			const body = await readBody(req);
			const { orderId, paymentId, signature } = body;
			const orders = mongo.collection('orders');
			const order = orders.findOne({ orderId, userId: user._id });
			if (!order) return send(res, 404, { error: 'Order not found.' });
			if (!razorpay.verifySignature(orderId, paymentId, signature)) {
				return send(res, 400, { error: 'Payment signature verification failed.' });
			}
			orders.updateOne({ orderId }, { status: 'paid', paymentId });
			return send(res, 200, { verified: true, orderId, paymentId });
		}

		// ---------- Bookings ----------
		if (pathname === '/api/bookings' && req.method === 'POST') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in to complete a booking.' });
			const body = await readBody(req);
			const { type, itemName, amount, from, to, orderId, details, fareBreakdown, redeemPoints } = body;
			if (!type || !itemName || !amount) return send(res, 400, { error: 'Missing booking details.' });

			const orders = mongo.collection('orders');
			const order = orderId ? orders.findOne({ orderId, userId: user._id }) : null;
			if (!order || order.status !== 'paid') {
				return send(res, 402, { error: 'Payment not verified for this booking. Please complete payment first.' });
			}

			const booking = mongo.collection('bookings').insertOne({
				userId: user._id,
				type,
				itemName,
				amount,
				from: from || null,
				to: to || null,
				pnr: generatePnr(),
				orderId,
				paymentId: order.paymentId,
				details: details || {},
				fareBreakdown: fareBreakdown || null,
				createdAt: new Date().toISOString()
			});
			orders.updateOne({ orderId }, { status: 'used' });

			const pointsToRedeem = Math.max(0, Math.min(Number(redeemPoints) || 0, user.points));
			const pointsEarned = Math.max(1, Math.round(Number(amount) * 0.02));
			mongo.collection('users').updateOne({ _id: user._id }, { points: user.points - pointsToRedeem + pointsEarned });

			const block = ledger.addPaymentBlock({
				bookingId: booking._id,
				userId: user._id,
				type,
				itemName,
				amount,
				paymentId: order.paymentId,
				paidAt: booking.createdAt
			});
			mongo.collection('notifications').insertOne({
				userId: user._id, title: 'Booking confirmed', body: `${itemName} \u00b7 PNR ${booking.pnr} \u00b7 You earned ${pointsEarned} reward points.`,
				kind: 'booking', read: false, createdAt: new Date().toISOString()
			});
			return send(res, 201, {
				booking: Object.assign({}, booking, { liveStatus: computeLiveStatus(booking) }),
				paymentBlock: block,
				chainValid: ledger.isValid(),
				pointsEarned,
				pointsRedeemed: pointsToRedeem
			});
		}

		if (pathname === '/api/bookings' && req.method === 'GET') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in to view your bookings.' });
			const bookings = mongo
				.collection('bookings')
				.find({ userId: user._id })
				.map((b) => Object.assign({}, b, { liveStatus: computeLiveStatus(b) }))
				.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
			return send(res, 200, { bookings });
		}

		const statusMatch = pathname.match(/^\/api\/bookings\/([a-f0-9]+)\/status$/);
		if (statusMatch && req.method === 'GET') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			const booking = mongo.collection('bookings').findOne({ _id: statusMatch[1], userId: user._id });
			if (!booking) return send(res, 404, { error: 'Booking not found.' });
			return send(res, 200, { bookingId: booking._id, liveStatus: computeLiveStatus(booking) });
		}

		const ticketMatch = pathname.match(/^\/api\/bookings\/([a-f0-9]+)\/ticket\.pdf$/);
		if (ticketMatch && req.method === 'GET') {
			const user = getUserFromReq(req);
			if (!user) return send(res, 401, { error: 'Please log in.' });
			const booking = mongo.collection('bookings').findOne({ _id: ticketMatch[1], userId: user._id });
			if (!booking) return send(res, 404, { error: 'Booking not found.' });
			const live = computeLiveStatus(booking);
			const d = booking.details || {};
			const durationLabel = d.durationMins ? `${Math.floor(d.durationMins / 60)}h ${d.durationMins % 60}m` : '';
			const pdf = pdfTicket.generateTicketPdf({
				pnr: booking.pnr,
				bookingId: booking._id,
				passengerName: d.travelerName || user.name,
				airlineName: d.airlineName || booking.itemName,
				airlineCode: d.airlineCode || '',
				flightNo: d.flightNo || '',
				type: booking.type,
				itemName: booking.itemName,
				from: booking.from || d.from || 'DEL',
				to: booking.to || d.to || 'BOM',
				depTime: d.depTime || '--:--',
				arrTime: d.arrTime || '--:--',
				depDate: d.depDate || '',
				terminalDep: d.terminalDep || '-',
				terminalArr: d.terminalArr || '-',
				gate: d.gate || '-',
				boardingTime: d.boardingTime || d.depTime || '--:--',
				seat: d.seat || 'To be allocated',
				className: d.className || 'Economy',
				baggage: d.baggage || '15kg check-in + 7kg cabin',
				meal: d.meal || 'Not specified',
				bookingDate: booking.createdAt,
				paymentStatus: 'PAID',
				amount: booking.amount,
				durationLabel
			});
			res.writeHead(200, {
				'Content-Type': 'application/pdf',
				'Content-Disposition': `attachment; filename="gotrip-ticket-${booking.pnr}.pdf"`,
				'Content-Length': pdf.length
			});
			return res.end(pdf);
		}

		// ---------- Blockchain ledger ----------
		if (pathname === '/api/ledger' && req.method === 'GET') {
			const chain = ledger.getChain();
			return send(res, 200, { chain, valid: ledger.isValid() });
		}

		// ---------- AI travel assistant (rule-based, uses the site's own data) ----------
		if (pathname === '/api/assistant' && req.method === 'POST') {
			const body = await readBody(req);
			const message = String(body.message || '').toLowerCase();
			const cities = Object.keys(WEATHER_DEMO);
			const mentionedCity = cities.find((c) => message.includes(c));
			const typeKeywords = { hotel: 'hotels', flight: 'flights', train: 'trains', bus: 'buses', package: 'packages' };
			const mentionedType = Object.keys(typeKeywords).find((k) => message.includes(k));
			const budgetMatch = message.match(/(\d{3,7})/);

			let reply;
			if (message.includes('weather')) {
				reply = mentionedCity
					? `Demo weather for ${mentionedCity}: ${WEATHER_DEMO[mentionedCity]}. (Simulated \u2014 no live weather feed in this sandbox.)`
					: 'Tell me a destination (e.g. Goa, Manali, Kerala, Dubai, Jaipur) and I\'ll share demo weather info.';
			} else if (message.includes('attraction') || message.includes('places to visit') || message.includes('see') || message.includes('sightsee')) {
				reply = mentionedCity
					? `Top nearby attractions in ${mentionedCity}: ${(ATTRACTIONS_DEMO[mentionedCity] || []).join(', ')}.`
					: 'Mention a destination and I\'ll suggest nearby attractions.';
			} else if (message.includes('budget')) {
				const budget = budgetMatch ? Number(budgetMatch[1]) : null;
				if (budget) {
					const stay = Math.round(budget * 0.4), travel = Math.round(budget * 0.25), food = Math.round(budget * 0.2), activities = budget - stay - travel - food;
					const affordable = inventory.cheapestAcrossTypes(mentionedCity || '');
					reply = `For a \u20b9${budget.toLocaleString('en-IN')} budget${mentionedCity ? ' to ' + mentionedCity : ''}, I\'d suggest roughly: stay \u20b9${stay.toLocaleString('en-IN')}, travel \u20b9${travel.toLocaleString('en-IN')}, food \u20b9${food.toLocaleString('en-IN')}, activities \u20b9${activities.toLocaleString('en-IN')}.` +
						(affordable ? ` Cheapest match I found: ${affordable.name} (${affordable.type}) at \u20b9${affordable.price.toLocaleString('en-IN')}.` : '');
				} else {
					reply = 'Tell me your total budget in rupees (e.g. "plan a trip to Goa under 20000") and I\'ll suggest a split across stay, travel, food and activities.';
				}
			} else if (message.includes('itinerary') || message.includes('plan a trip') || message.includes('trip plan') || (message.includes('plan') && mentionedCity)) {
				const spots = ATTRACTIONS_DEMO[mentionedCity] || ['a local market', 'a scenic viewpoint', 'a heritage site'];
				reply = mentionedCity
					? `Sample 3-day ${mentionedCity} itinerary \u2014 Day 1: arrive & explore ${spots[0]}; Day 2: ${spots[1] || 'local sightseeing'} + leisure; Day 3: ${spots[2] || 'shopping'} before departure. Want me to find flights or hotels for this?`
					: 'Which destination are you planning a trip to? I can sketch a simple day-by-day itinerary.';
			} else if (message.includes('recommend') || message.includes('suggest') || message.includes('where should i go') || message.includes('destination')) {
				reply = 'Popular picks right now: Goa for beaches, Manali for mountains, Kerala for backwaters, Jaipur for heritage, and Dubai for a city + shopping getaway. Want details on any of these?';
			} else if ((message.includes('cheap') || message.includes('best price') || message.includes('lowest'))) {
				const type = mentionedType ? typeKeywords[mentionedType] : 'flights';
				const results = inventory.search(type, '', mentionedCity || '');
				if (results.length) {
					const top = results[0];
					reply = `The best price I can find right now is ${top.name} for \u20b9${top.price.toLocaleString('en-IN')}${mentionedCity ? ` towards ${mentionedCity}` : ''}. Search "${type}" on the home page to book it.`;
				} else {
					reply = "I couldn't find a match for that \u2014 try mentioning a city and whether you want flights, hotels, trains, buses, or packages.";
				}
			} else if (mentionedType === 'hotel' && mentionedCity) {
				const results = inventory.search('hotels', '', mentionedCity);
				reply = results.length ? `Top hotel pick for ${mentionedCity}: ${results[0].name} \u2014 \u20b9${results[0].price.toLocaleString('en-IN')}/night, ${results[0].rating}\u2605 rating.` : `I don\'t have hotel data for ${mentionedCity} yet.`;
			} else if (mentionedType === 'flight' && mentionedCity) {
				const results = inventory.search('flights', '', mentionedCity);
				reply = results.length ? `Top flight pick to ${mentionedCity}: ${results[0].name} \u2014 \u20b9${results[0].price.toLocaleString('en-IN')}, ${results[0].meta}.` : `I don\'t have flight data for ${mentionedCity} yet.`;
			} else if (mentionedCity) {
				const best = inventory.cheapestAcrossTypes(mentionedCity);
				reply = best
					? `For ${mentionedCity}, the cheapest option overall is ${best.name} (${best.type}) at \u20b9${best.price.toLocaleString('en-IN')}. Want hotels, flights, trains, or buses specifically?`
					: `I don't have data for ${mentionedCity} yet. Try Goa, Manali, Kerala, Dubai, or Jaipur.`;
			} else if (message.includes('wishlist')) {
				reply = 'You can tap the heart icon on any destination or search result to save it to your wishlist, and view it anytime from your profile.';
			} else if (message.includes('baggage')) {
				reply = 'Baggage allowance is shown on every flight card (usually 15-25kg check-in + 7-8kg cabin) and again on your e-ticket.';
			} else if (message.includes('check-in') || message.includes('checkin')) {
				reply = 'Web check-in typically opens 48 hours before departure. Your boarding time and gate will appear on your PDF ticket.';
			} else if (message.includes('cancel') || message.includes('refund')) {
				reply = 'Most bookings on GoTrip offer free cancellation \u2014 check the refundable badge on flights or the cancellation policy on hotels, and see your booking status in your profile.';
			} else if (message.includes('coupon') || message.includes('discount') || message.includes('offer')) {
				reply = 'You can apply a coupon code, a gift card, or redeem reward points on the payment page \u2014 try GOTRIP10 or WEEKEND15 as demo coupons.';
			} else if (message.includes('pay') || message.includes('payment')) {
				reply = 'Payments are processed through our Razorpay-style secure checkout (UPI, cards, net banking, wallets, or EMI), and every successful payment is recorded on our blockchain ledger for transparency.';
			} else if (message.includes('faq') || message.includes('help')) {
				reply = 'Common questions: cancellations are free on most fares, OTPs expire in 10 minutes, reward points are worth \u20b90.25 each, and every payment is ledger-verified. Ask me anything specific!';
			} else {
				reply = "I'm your GoTrip travel assistant \u2014 ask me things like \"cheapest flight to Goa\", \"plan a trip to Jaipur\", \"weather in Kerala\", or \"budget trip to Dubai under 30000\" and I'll help using live listings.";
			}
			return send(res, 200, { reply });
		}

		if (pathname.startsWith('/api/')) {
			return send(res, 404, { error: 'Unknown API route.' });
		}

		serveStatic(req, res, pathname);
	} catch (err) {
		send(res, 500, { error: 'Server error', detail: err.message });
	}
});

server.listen(PORT, () => {
	console.log(`GoTrip server running at http://localhost:${PORT}`);
});
