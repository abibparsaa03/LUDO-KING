/**
 * Firestore Security Rules Emulator Test Suite (LUDO-KING)
 *
 * Tests 2 normal accounts (alice, bob) + 1 attacker (mallory) against:
 * 1. Gap 1: friendRequests (sender cannot self-accept; immutable fromUid/toUid)
 * 2. Gap 2: leaderboard (attacker cannot overwrite another user's doc)
 * 3. Gap 3: conversations (participant cannot mutate participants array)
 * 4. Gap 4: users/{uid}/friends/{friendUid} (requires accepted friendRequest; both sides can unfriend)
 * 5. Rev 2: Private Chat getDoc on non-existent deterministic conversationId succeeds for members, blocked for outsiders
 * 6. Rev 10: Multimedia chat messages & custom sticker size/ownership bounds
 *
 * Prasyarat menjalankan di lokal:
 *   1. JDK 21+ terpasang (untuk Firebase Firestore Emulator)
 *   2. npm install -D @firebase/rules-unit-testing firebase
 *   3. npx firebase-tools emulators:exec --only firestore "node tests/firestore-rules.test.mjs"
 */

import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  collection,
} from 'firebase/firestore';

const PROJECT_ID = 'ludo-king-3be6e';
const RULES_PATH = path.resolve(process.cwd(), 'firestore.rules');

const ALICE = 'uid_alice_001';
const BOB = 'uid_bob_002';
const MALLORY = 'uid_mallory_999';

function makeConvId(a, b) {
  return [a, b].sort().join('_');
}

async function run() {
  const rules = fs.readFileSync(RULES_PATH, 'utf8');
  const testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules },
  });

  const aliceDb = testEnv.authenticatedContext(ALICE).firestore();
  const bobDb = testEnv.authenticatedContext(BOB).firestore();
  const malloryDb = testEnv.authenticatedContext(MALLORY).firestore();

  try {
    console.log('1. Testing Gap 1: friendRequests...');
    const reqId = `${ALICE}_${BOB}`;
    const aliceReqRef = doc(aliceDb, 'friendRequests', reqId);
    const bobReqRef = doc(bobDb, 'friendRequests', reqId);
    const malloryReqRef = doc(malloryDb, 'friendRequests', reqId);

    // Alice can send pending request to Bob
    await assertSucceeds(
      setDoc(aliceReqRef, {
        fromUid: ALICE,
        toUid: BOB,
        status: 'pending',
      })
    );

    // Attacker / Sender CANNOT self-accept
    await assertFails(updateDoc(aliceReqRef, { status: 'accepted' }));
    await assertFails(updateDoc(malloryReqRef, { status: 'accepted' }));

    // Bob CANNOT mutate fromUid/toUid while accepting
    await assertFails(
      updateDoc(bobReqRef, {
        fromUid: MALLORY,
        status: 'accepted',
      })
    );

    // Bob CAN accept legitimately
    await assertSucceeds(updateDoc(bobReqRef, { status: 'accepted' }));

    console.log('2. Testing Gap 4: users/{uid}/friends/{friendUid}...');
    // Mallory CANNOT inject herself into Alice's friends list (no accepted request)
    await assertFails(
      setDoc(doc(malloryDb, 'users', ALICE, 'friends', MALLORY), {
        uid: MALLORY,
        username: 'Mallory',
      })
    );

    // With accepted friendRequest(ALICE_BOB), Bob CAN create both friend links
    await assertSucceeds(
      setDoc(doc(bobDb, 'users', BOB, 'friends', ALICE), {
        uid: ALICE,
        username: 'Alice',
      })
    );
    await assertSucceeds(
      setDoc(doc(bobDb, 'users', ALICE, 'friends', BOB), {
        uid: BOB,
        username: 'Bob',
      })
    );

    // Both sides can unfriend even after request cleanup
    await assertSucceeds(deleteDoc(bobReqRef));
    await assertSucceeds(deleteDoc(doc(aliceDb, 'users', ALICE, 'friends', BOB)));
    await assertSucceeds(deleteDoc(doc(aliceDb, 'users', BOB, 'friends', ALICE)));

    console.log('3. Testing Gap 2: leaderboard/{docId}...');
    await assertSucceeds(
      setDoc(doc(aliceDb, 'leaderboard', ALICE), {
        uid: ALICE,
        username: 'Alice',
        xp: 120,
      })
    );

    // Mallory CANNOT overwrite Alice's leaderboard doc even by setting uid = MALLORY
    await assertFails(
      setDoc(doc(malloryDb, 'leaderboard', ALICE), {
        uid: MALLORY,
        username: 'Hacked',
        xp: 999999,
      })
    );
    await assertFails(
      updateDoc(doc(malloryDb, 'leaderboard', ALICE), {
        uid: MALLORY,
        xp: 999999,
      })
    );

    // Alice CAN update her own leaderboard doc
    await assertSucceeds(
      updateDoc(doc(aliceDb, 'leaderboard', ALICE), {
        uid: ALICE,
        xp: 180,
      })
    );

    console.log('4. Testing Gap 3 & Rev 2: conversations & private messages...');
    const convId = makeConvId(ALICE, BOB);

    // Rev 2: Member CAN getDoc non-existent deterministic conversationId without permission-denied
    const initialSnap = await assertSucceeds(getDoc(doc(aliceDb, 'conversations', convId)));
    assert.equal(initialSnap.exists(), false);

    // Outsider Mallory CANNOT getDoc Alice-Bob conversation
    await assertFails(getDoc(doc(malloryDb, 'conversations', convId)));

    // Alice creates deterministic conversation
    await assertSucceeds(
      setDoc(doc(aliceDb, 'conversations', convId), {
        participants: [ALICE, BOB].sort(),
        lastMessage: '',
        unreadBy: { [ALICE]: 0, [BOB]: 0 },
      })
    );

    // Gap 3: Alice CANNOT modify participants array to inject Mallory
    await assertFails(
      updateDoc(doc(aliceDb, 'conversations', convId), {
        participants: [ALICE, BOB, MALLORY],
      })
    );

    // Alice CAN update unreadBy / lastMessage while keeping participants intact
    await assertSucceeds(
      updateDoc(doc(aliceDb, 'conversations', convId), {
        lastMessage: 'Halo Bob!',
      })
    );

    // Rev 10: Alice can send text, builtin sticker, and small image; Mallory blocked
    const aliceMsgCol = collection(aliceDb, 'conversations', convId, 'messages');
    const malloryMsgCol = collection(malloryDb, 'conversations', convId, 'messages');
    await assertSucceeds(
      addDoc(aliceMsgCol, {
        senderUid: ALICE,
        senderName: 'Alice',
        type: 'text',
        text: 'Ayo mabar Ludo!',
      })
    );
    await assertSucceeds(
      addDoc(aliceMsgCol, {
        senderUid: ALICE,
        senderName: 'Alice',
        type: 'sticker',
        stickerId: 'stk_crown',
      })
    );
    await assertFails(
      addDoc(malloryMsgCol, {
        senderUid: MALLORY,
        senderName: 'Mallory',
        type: 'text',
        text: 'Menyusup!',
      })
    );
    // Oversized image payload (> 350KB) must fail
    await assertFails(
      addDoc(aliceMsgCol, {
        senderUid: ALICE,
        senderName: 'Alice',
        type: 'image',
        mediaData: 'A'.repeat(360000),
      })
    );

    console.log('5. Testing Rev 10: custom stickers ownership & size...');
    await assertSucceeds(
      addDoc(collection(aliceDb, 'users', ALICE, 'stickers'), {
        dataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      })
    );
    await assertFails(
      addDoc(collection(malloryDb, 'users', ALICE, 'stickers'), {
        dataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      })
    );

    console.log('ALL FIRESTORE SECURITY RULES TESTS PASSED!');
  } finally {
    await testEnv.cleanup();
  }
}

run().catch((err) => {
  console.error('TEST SUITE FAILED:', err);
  process.exit(1);
});
