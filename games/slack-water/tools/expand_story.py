#!/usr/bin/env python3
"""Slack Water, expanded: from fifteen chapters in one city to twenty-one that
leave it and come back.

    python3 -I tools/expand_story.py tools/story_base.json story.json

story_base.json is the fifteen-chapter story Quovel's story mode wrote and
checked (tools/write_story.py). This script keeps its people, its heartbreak
and eleven of its chapters as they were, and adds:

  * a voice for every person (the description tools/make_voices.py casts from)
  * six new people: a journalist, an arms broker, a ship's master, a café
    owner, an old dock worker, a fisherman
  * six new chapters -- two places to walk and talk (Harrow Market, Salvadra),
    a freighter sinking in a gale, a chase across a white town's roofs, a
    snowbound rail pass, an island villa
  * four choices that change scenes after them and the ending
  * a fourth act and two endings

Every condition here is ONE flag (or its negation), and every choice sets one
of two flags, so playing the story once taking every first answer and once
taking every second plays every beat (tests/selftest.gd does exactly that).
"""
import copy
import json
import sys

TOMAS, IRIS, SALLOW = "Tomas Hale", "Iris Okafor", "Victor Sallow"
NADIA, LUCA, BRASK, RUSK, RUTH, DANIEL = (
    "Nadia Hale", "Luca Hale", "Anton Brask", "Dima Rusk", "Ruth Calloway", "Daniel Okafor")
MIRA, VOSS, ORLEN, BENNY, FEN, TOME = (
    "Mira Castell", "Halden Voss", "Captain Orlen", "Benny Arros", "Old Fen", "Tome Ruas")


def S(stage, time, weather, cast, *beats, **extra):
    s = {"stage": stage, "time": time, "weather": weather, "cast": list(cast), "beats": list(beats)}
    s.update(extra)
    return s


def B(who, line=None, do="talk", shot="auto", radio=False, hold=None, when=None, mood=None):
    b = {"who": who, "line": line, "do": do, "shot": shot}
    if radio:
        b["radio"] = True
    if hold is not None:
        b["hold"] = hold
    if when:
        b["if"] = when
    if mood:
        b["mood"] = mood
    return b


def C(text, hold=3.5, when=None):
    b = {"who": "caption", "line": text, "do": "idle", "shot": "wide", "hold": hold}
    if when:
        b["if"] = when
    return b


def R(who, line, when=None, mood=None):
    return B(who, line, do="idle", radio=True, when=when, mood=mood)


def CHOICE(question, a_text, a_flag, b_text, b_flag):
    return {"who": "choice", "line": question, "do": "idle", "shot": "auto",
            "options": [{"text": a_text, "set": a_flag}, {"text": b_text, "set": b_flag}]}


VOICES = {
    TOMAS: "A man in his early forties from a northern English port town, a low quiet baritone with a little gravel in it, tired, economical with words, holding a lot back",
    IRIS: "A British-Nigerian woman in her fifties, a measured warm alto, precise London diction, dry humour, calm authority",
    SALLOW: "A man in his sixties, a cultured southern English voice, smooth and unhurried, a politician's charm with something cold underneath",
    NADIA: "A woman in her late thirties, a bright clear voice with a northern English accent, quick, warm, teasing, laughs easily",
    LUCA: "A man in his early thirties, northern English port-town accent, a lighter and faster voice than his brother's, defensive, boyish",
    BRASK: "A man in his forties, a hard flat voice, a Scandinavian accent in English, clipped military delivery",
    RUSK: "A man in his sixties, soft husky voice with a smoker's rasp, an Eastern European accent, polite and careful",
    RUTH: "A woman in her fifties, a Scottish accent, dry, tired and plain-spoken, a detective's steadiness",
    DANIEL: "A man in his mid twenties, a London accent, earnest and gentle, frightened but trying not to show it",
    MIRA: "A woman in her thirties, a Southern European accent in English, quick and sharp, sardonic, warm underneath",
    VOSS: "A man in his late forties, soft-spoken, a refined mid-Atlantic accent, very calm, almost kind, chilling",
    ORLEN: "A man in his fifties, a gravelly voice, a Dutch accent in English, a ship's master, blunt and weary",
    BENNY: "A man in his sixties, a warm deep voice, a Southern European accent, gentle humour",
    FEN: "A man in his seventies, a northern English dock worker's voice, gravelly, slow and wry",
    TOME: "A man in his fifties, a Southern European fisherman, gruff, few words, a deep voice",
}

NEW_CAST = [
    {"name": MIRA, "role": "an investigative journalist in Salvadra who has chased the Marrow Line for two years", "look": "woman_brown_blazer"},
    {"name": VOSS, "role": "owner of the Marrow Line; sells rifles to wars and buys the ports they pass through", "look": "man_broker_suit"},
    {"name": ORLEN, "role": "master of the freighter Corvina", "look": "ship_captain"},
    {"name": BENNY, "role": "keeps a café in Salvadra's old town and asks no questions", "look": "man_grey_shirt"},
    {"name": FEN, "role": "has worked Harrow fish market for fifty years and sees everything", "look": "dock_worker"},
    {"name": TOME, "role": "a Salvadra fisherman who saw the trucks", "look": "man_fishing_vest"},
]


# ---------------------------------------------------------------- new chapters
def harrow_market():
    """Chapter 5: a place to walk and talk, the morning after Luca's name."""
    return {
        "n": 5, "title": "Harrow Market", "kind": "hub",
        "setting": "Harrow fish market, Calder · 06:30 · rain",
        "synopsis": ("The morning after the crane log. Tomas walks Harrow market in daylight among the traders, "
                     "looking for the Marrow Line's paymaster -- and finds his brother buying coffee."),
        "objective": "Learn when Dima Rusk counts the money, and talk to Luca.",
        "twist": "The honest police inspector Iris won't trust yet finds Tomas first.",
        "cutscenes": {
            "intro": [
                S("apartment", "Fenwick Street · 06:00", "rain", [TOMAS, NADIA],
                  C("The morning after.", 3.0),
                  B(NADIA, "You didn't sleep.", "sit_talk", "medium"),
                  B(TOMAS, "I was counting cranes.", "sit", "close"),
                  B(NADIA, "Luca's at Harrow every morning. Coffee from the van by the ice house, two sugars, since he was twelve.", "sit_talk", "close", mood="warm"),
                  B(TOMAS, "You remember how he takes his coffee.", "listen", "over"),
                  B(NADIA, "I remember everything about the people you love. Somebody has to.", "sit_talk", "close", mood="warm"),
                  B(TOMAS, "If he's in it --", "talk_sad", "close"),
                  B(NADIA, "Then he's still in it with us. Go and talk to him like a brother, not like a burglar.", "sit_talk", "close"),
                  B(TOMAS, None, "thoughtful", "wide", hold=2.0)),
            ],
            "outro": [
                S("safehouse", "Tanner Street · 08:15", "rain", [TOMAS, IRIS],
                  B(IRIS, "Thursday, four o'clock, the cold store behind the market. Rusk counts it himself.", "documents", "medium"),
                  B(TOMAS, "A policewoman was waiting for me by the ice house. Calloway.", "talk", "close"),
                  B(IRIS, "Ruth Calloway is honest, which in Calder makes her lonely. What did she want?", "listen", "close"),
                  B(TOMAS, "To tell me somebody's going to get killed.", "talk", "close"),
                  B(IRIS, "She's not wrong. She's just early.", "thoughtful", "close"),
                  B(TOMAS, "Luca lied to me. Badly. He always lied badly.", "talk_sad", "close", when="luca_pushed"),
                  B(TOMAS, "I let Luca go. I didn't want to hear it in a fish market.", "talk_sad", "close", when="luca_trusted"),
                  B(IRIS, "Then hear it on Thursday, from the man who pays him.", "talk", "two")),
            ],
        },
        "talks": {
            "fen": [S("mission", "Harrow fish market · 06:40", "rain", [TOMAS, FEN],
                      B(FEN, "You're Hale's boy. The diver. Your dad used to buy his crab off me.", "talk", "medium"),
                      B(TOMAS, "Somebody pays the night crews in cash, Fen. Out of a coat.", "talk", "close"),
                      B(FEN, "Tweed coat. Grey hair. Never sits with his back to a door.", "thoughtful", "close"),
                      B(FEN, "Thursdays he goes in the cold store before the traders come. Comes out lighter.", "talk", "close"),
                      B(TOMAS, "Thank you.", "talk", "close"),
                      B(FEN, "Don't thank me. I never saw you, and I'm too old to have seen anything.", "shrug", "two"))],
            "luca": [S("mission", "The coffee van · 06:50", "rain", [TOMAS, LUCA],
                       B(LUCA, "Tom? You're up early. You're never up early.", "talk", "medium"),
                       B(TOMAS, "Two sugars.", "talk", "close"),
                       B(LUCA, "Since I was twelve. What's wrong? Is it Nadia?", "talk_nervous", "close"),
                       B(TOMAS, "Nadia's fine. I wanted to see you.", "talk", "close"),
                       B(LUCA, "You never want to see me. You want to fix me.", "deny", "close"),
                       CHOICE("Luca is holding his coffee too tightly.",
                              "\"Then I'll just see you. Drink your coffee.\"", "luca_trusted",
                              "\"Who do you load for at night, Luca?\"", "luca_pushed"),
                       B(LUCA, "Yeah. Okay. It's good to see you, Tom. It is.", "talk_sad", "close", when="luca_trusted"),
                       B(LUCA, "The port. Same as always. What kind of question is that?", "talk_angry", "close", when="luca_pushed"),
                       B(TOMAS, "The kind you just answered.", "talk_sad", "close", when="luca_pushed"),
                       B(LUCA, "I've got a shift.", "nervous", "wide"))],
            "ruth": [S("mission", "Behind the ice house · 07:05", "rain", [TOMAS, RUTH],
                       B(RUTH, "Mr Hale. Ruth Calloway, Calder police. Don't run. My knees won't take it.", "talk", "medium"),
                       B(TOMAS, "I wasn't going to.", "listen", "close"),
                       B(RUTH, "Somebody copied a gate log, pulled a chip out of a weighbridge, and walked out of the harbour tower without a scratch.", "talk", "close"),
                       B(RUTH, "Whoever you're working for, Mr Hale, they're going to get somebody killed.", "talk", "close"),
                       B(TOMAS, "And if I came to you instead?", "talk", "close"),
                       B(RUTH, "Then I'd lose your evidence by lunchtime, and hate myself by tea. Not yet. Come back when it's big enough that they can't lose it.", "thoughtful", "two"))],
        },
    }


def open_water():
    """Chapter 15: the Corvina in a gale; free Daniel; the ship goes down."""
    return {
        "n": 15, "title": "Open Water", "kind": "set-piece",
        "setting": "The freighter Corvina, off the cape in a gale · 03:10 · storm",
        "synopsis": ("Two nights out, in the worst of the storm, Tomas comes up out of the hold to find Daniel -- "
                     "and the forward hatch tears open. The Corvina starts to go down with the rifles in her."),
        "objective": "Free Daniel, then reach the lifeboat before the ship goes under.",
        "twist": "The captain sees them go, and lets them.",
        "cutscenes": {
            "intro": [
                S("ship_hold", "The Corvina, forward hold · two nights out", "storm", [TOMAS],
                  C("Two nights at sea.", 3.0),
                  B(TOMAS, None, "crouch", "wide", hold=2.0),
                  R(IRIS, "Tomas -- if you can hear this -- I can't --", mood="afraid"),
                  B(TOMAS, "Iris? Iris.", "phone", "close"),
                  B(TOMAS, None, "phone", "close", hold=2.0),
                  B(TOMAS, "Nothing. Just the sea.", "talk_sad", "close", mood="whisper")),
                S("ship_deck", "The bridge wing · 03:05", "storm", [ORLEN],
                  R(VOSS, "Captain. My cargo?"),
                  B(ORLEN, "Lashed and dry. The boy too. Two days to Salvadra if this lets up.", "phone", "medium"),
                  R(VOSS, "If the boy becomes a difficulty, the sea is very large, Captain."),
                  B(ORLEN, None, "phone", "close", hold=2.5),
                  B(ORLEN, "I've buried men at sea, Mr Voss. I've never thrown one in.", "talk", "close", mood="angry"),
                  R(VOSS, "There's a first time for most things. Good night."),
                  B(ORLEN, None, "thoughtful", "wide", hold=2.0)),
            ],
            "outro": [
                S("ship_deck", "The bridge wing · 03:40", "storm", [ORLEN],
                  C("The Corvina has a minute left.", 3.0),
                  B(ORLEN, "Lifeboat two's away. Two men in her. The boy and the one from the hold.", "look_around", "medium"),
                  B(ORLEN, None, "thoughtful", "close", hold=2.0),
                  B(ORLEN, "No light on them. Let them go. The sea can have the rest of it.", "talk", "close"),
                  B(ORLEN, None, "look_around", "wide", hold=3.0)),
                S("pier", "A beach below Salvadra · dawn", "dawn", [TOMAS, DANIEL],
                  C("Salvadra. Three hundred miles south.", 4.0),
                  B(DANIEL, "Where are we?", "talk_nervous", "medium"),
                  B(TOMAS, "Somewhere that sells rifles.", "talk", "close"),
                  B(DANIEL, "You came for me. You don't even know me.", "talk_sad", "close"),
                  B(TOMAS, "I know your mother.", "talk", "close"),
                  B(DANIEL, "Is that a good thing?", "listen", "close"),
                  B(TOMAS, None, "look_around", "close", hold=2.0),
                  B(TOMAS, "Ask me when we're home.", "talk_sad", "two")),
            ],
        },
    }


def salvadra():
    """Chapter 16: the white town; a journalist, a fisherman, a phone call."""
    return {
        "n": 16, "title": "Salvadra", "kind": "hub",
        "setting": "Salvadra old town · 20:30 · clear",
        "synopsis": ("Nothing but wet clothes and a customs badge. A café owner gives them a room; a journalist who has "
                     "been hunting the Marrow Line for two years gives them a way in. The town is beautiful and it is for sale."),
        "objective": "Find where the rifles go next, and find Dima Rusk.",
        "twist": "Rusk is in Salvadra, two streets away, paying Voss's local man.",
        "cutscenes": {
            "intro": [
                S("cafe", "Café Arros · 19:00", "clear", [TOMAS, DANIEL, BENNY],
                  C("Salvadra.", 3.0),
                  B(BENNY, "You came out of the sea with nothing and a policeman's badge. I don't want to know which of you is the policeman.", "talk", "medium", mood="warm"),
                  B(TOMAS, "Neither of us, now.", "talk", "close"),
                  B(BENNY, "Good. Upstairs. There is soup. There is a shower that works if you are kind to it.", "talk", "close", mood="warm"),
                  B(DANIEL, "Why are you helping us?", "talk_nervous", "close"),
                  B(BENNY, "Because the ship you came on killed my nephew's village. Not the ship. What was in it.", "talk_sad", "close"),
                  B(BENNY, None, "thoughtful", "wide", hold=2.0)),
                S("oldtown", "Rua das Flores · 20:20", "clear", [TOMAS, MIRA],
                  B(MIRA, "The Corvina. Benny says you were on her. Nobody is ever on her twice.", "talk", "medium"),
                  B(TOMAS, "Who are you?", "listen", "close"),
                  B(MIRA, "Mira Castell. I write about Halden Voss for a paper nobody reads, and he has me followed for it, so he reads it.", "talk", "close"),
                  B(TOMAS, "Voss.", "talk", "close"),
                  B(MIRA, "He owns the Marrow Line. The ships, the trucks, the train over the Varga pass. And a little island where nobody can hear anything.", "talk", "close"),
                  B(MIRA, "Your harbour commissioner isn't the top of anything, Mr Hale. He's a customer.", "talk", "two")),
            ],
            "outro": [
                S("oldtown", "Rua das Flores · 23:10", "clear", [TOMAS, MIRA, DANIEL],
                  B(MIRA, "Rusk is at the Miramar, room nine. Tomorrow night he pays Voss's man at the night market.", "talk", "medium"),
                  B(TOMAS, "Then tomorrow night I'll be at the night market.", "talk", "close"),
                  B(DANIEL, "My mother's voice. She sounded a hundred years old.", "talk_sad", "close", when="daniel_called"),
                  B(TOMAS, "She'll get younger.", "talk", "close", when="daniel_called"),
                  B(DANIEL, "She still thinks I'm in a cell. Every night I don't call, she thinks it.", "talk_sad", "close", when="daniel_waits"),
                  B(TOMAS, "Every night you don't call, Sallow doesn't know where you are.", "talk", "close", when="daniel_waits"),
                  B(MIRA, "Rusk knows your face, Mr Hale. When he sees you, he will run.", "talk", "close"),
                  B(TOMAS, "Good. I used to be fast.", "shrug", "two")),
            ],
        },
        "talks": {
            "mira": [S("mission", "Rua das Flores · 20:40", "clear", [TOMAS, MIRA],
                       B(MIRA, "The trucks load at the old customs quay at night and go up to the rail yard at Varga.", "talk", "medium"),
                       B(MIRA, "From Varga a train takes them over the pass to the border, and then to whoever is losing a war this year.", "talk", "close"),
                       B(TOMAS, "You've seen the trucks?", "listen", "close"),
                       B(MIRA, "I have seen everything, and printed half of it. Ask Tome on the harbour wall. He counts them.", "talk", "two"))],
            "tome": [S("mission", "The harbour wall · 21:00", "clear", [TOMAS, TOME],
                       B(TOME, "Eleven trucks last Friday. Long crates. Too heavy for fish, too careful for furniture.", "talk", "medium"),
                       B(TOMAS, "Where do they go?", "talk", "close"),
                       B(TOME, "Up the hill road. To the trains. Everything goes to the trains.", "thoughtful", "close"),
                       B(TOME, "My son drives one. He doesn't ask. Nobody here asks. That is how you keep a son.", "talk_sad", "two"))],
            "daniel": [S("mission", "Café Arros, upstairs · 21:30", "clear", [TOMAS, DANIEL],
                         B(DANIEL, "Benny has a phone. I could call her. Just to say I'm not dead.", "talk_nervous", "medium"),
                         B(TOMAS, "Sallow has the Lantern Office watched. Every call that goes there, Brask hears.", "talk", "close"),
                         B(DANIEL, "She gave your wife's address away for me. She should at least know it worked.", "talk_sad", "close"),
                         CHOICE("Daniel is holding Benny's phone.",
                                "\"Call her. She should hear it from you.\"", "daniel_called",
                                "\"Not yet. If Sallow hears you're alive, he'll use her to find you.\"", "daniel_waits"),
                         B(DANIEL, "Mum? Mum, it's me. No -- no, I'm all right. I'm all right.", "phone", "close", when="daniel_called"),
                         B(DANIEL, "Okay. Not yet. But when we're home, I'm the one who tells her.", "talk_sad", "close", when="daniel_waits"))],
        },
    }


def white_city():
    """Chapter 17: the chase across the roofs and lanes."""
    return {
        "n": 17, "title": "The White City", "kind": "chase",
        "setting": "Salvadra old town, the night market to the cathedral steps · 22:00 · clear",
        "synopsis": ("Rusk sees Tomas across the night market and runs -- through the stalls, down the lanes, along the "
                     "lime-washed walls of a town he knows better than Tomas does -- to a car at the cathedral steps. "
                     "Mira pulls up in a hire car, and the chase goes out along the coast road."),
        "objective": "Keep Dima Rusk in sight to his car, then run his car off the coast road.",
        "talks": {
            "car": [
                S("oldtown", "The cathedral steps · 22:06", "clear", [TOMAS, MIRA],
                  C("The cathedral steps. Rusk's car is already moving.", 3.0),
                  B(TOMAS, None, "look_around", "wide", hold=1.2),
                  B(MIRA, "Get in! Get in -- he's taking the coast road!", "talk_angry", "medium", mood="shout"),
                  B(TOMAS, "Shift over. I'm driving.", "talk_angry", "close"),
                  B(MIRA, "It's a hire car, Tomas. Bring it back with all its doors.", "talk_nervous", "close", mood="afraid"),
                  B(TOMAS, "No promises.", "talk", "close")),
            ],
        },
        "twist": "Sallow doesn't buy from Voss. Voss owns him.",
        "cutscenes": {
            "intro": [
                S("market", "The night market · 21:55", "clear", [TOMAS, RUSK],
                  C("The night market.", 3.0),
                  B(RUSK, None, "documents", "medium", hold=2.0),
                  B(TOMAS, None, "look_around", "close", hold=1.5),
                  B(RUSK, "You.", "talk_nervous", "close", mood="afraid"),
                  B(RUSK, None, "nervous", "wide", hold=1.0)),
            ],
            "outro": [
                S("cafe", "Café Arros, the back room · 23:30", "clear", [TOMAS, RUSK, MIRA],
                  B(RUSK, "You've ruined a perfectly good jacket. Do you know how hard tweed is to find in this heat?", "sit_talk", "medium"),
                  B(TOMAS, "The rifles.", "talk_angry", "close"),
                  B(RUSK, "Friday. The night train over the Varga pass. Forty wagons of tractor parts that will never see a field.", "sit_talk", "close"),
                  B(MIRA, "And the money? Sallow's money?", "talk", "close"),
                  B(RUSK, "Sallow's money goes the other way, journalist. Voss pays him. Voss pays everybody. Sallow is a customer who forgot he was being sold.", "sit_talk", "close"),
                  B(TOMAS, "And Brask?", "talk", "close"),
                  B(RUSK, "Ah. Anton is Voss's man. Always was. Every customer gets a minder.", "sit_talk", "close"),
                  B(TOMAS, None, "grieve", "close", hold=2.5),
                  B(RUSK, "You didn't know. I'm sorry. Truly. I only count the money.", "talk_sad", "two")),
            ],
        },
    }


def varga_pass():
    """Chapter 18: snow, a rail yard, a train full of rifles."""
    return {
        "n": 18, "title": "Varga Pass", "kind": "combat",
        "setting": "The rail yard at the top of the Varga pass · 02:30 · snow",
        "synopsis": ("The night train stops at the top of the pass to change engines. Voss's mercenaries guard the "
                     "rifle wagons. Mira's contact in the border police is waiting in a siding -- if somebody throws the points."),
        "objective": "Photograph the rifle wagons' serial plates, throw the points into the police siding, and get clear.",
        "twist": "Voss is warned by noon -- and he knows exactly who to blame.",
        "cutscenes": {
            "intro": [
                S("train", "The night train to Varga · 01:10", "snow", [TOMAS, MIRA],
                  C("The night train. Three hours to the pass.", 3.5),
                  B(MIRA, "My brother drove an ambulance in the north. Four years ago. The rifles came over this pass.", "sit_talk", "medium"),
                  B(TOMAS, "I'm sorry.", "sit", "close"),
                  B(MIRA, "Everybody is sorry. I wanted to be useful. So I write it all down, and nobody reads it.", "sit_talk", "close"),
                  B(TOMAS, "My wife wrote it all down too.", "sit", "close", mood="sad"),
                  B(MIRA, "And?", "sit_talk", "close"),
                  B(TOMAS, "And they read it.", "sit", "close", mood="sad"),
                  B(MIRA, None, "sit", "close", hold=2.5),
                  B(MIRA, "Then let's make them read mine.", "sit_talk", "two")),
            ],
            "outro": [
                S("mountain", "The police siding · 04:15", "snow", [TOMAS, MIRA],
                  C("Forty wagons. Nine thousand rifles.", 3.5),
                  B(MIRA, "Every serial plate. Every wagon. They can't lose this, Tomas. It's too big to lose.", "talk", "medium", mood="warm"),
                  B(TOMAS, "Somebody once told me to come back when it was too big.", "talk", "close"),
                  B(MIRA, "Voss will know by noon.", "talk", "close"),
                  B(TOMAS, "Then I'll see him before lunch.", "talk", "close"),
                  B(MIRA, "Isla Morrow. Tome will take you. He won't like it.", "talk", "two")),
            ],
        },
    }


def isla_morrow():
    """Chapter 19: the island; the man who owns the line; a choice."""
    return {
        "n": 19, "title": "Isla Morrow", "kind": "stealth",
        "setting": "Halden Voss's villa, Isla Morrow · 19:40 · dusk",
        "synopsis": ("Voss's island: a stone terrace over the sea, bodyguards in suits, and a study where the Marrow "
                     "Line keeps the only honest books it has -- every payment, every port, every Victor Sallow."),
        "objective": "Copy Voss's ledger from his study, then face him.",
        "twist": "It was Brask, not Sallow, who decided Nadia had to die.",
        "cutscenes": {
            "intro": [
                S("ferry", "Tome's boat, off Isla Morrow · 19:20", "dusk", [TOMAS, TOME],
                  C("Isla Morrow.", 3.0),
                  B(TOME, "Rich men's island. I don't go closer than this.", "talk", "medium"),
                  B(TOMAS, "You don't have to.", "talk", "close"),
                  B(TOME, "My son drives the trucks. If you finish this, he drives fish.", "talk", "close"),
                  B(TOMAS, "If I finish this.", "look_around", "close"),
                  B(TOME, "Swim quietly. The water carries.", "talk", "two")),
            ],
            "outro": [
                S("ferry", "Tome's boat · 21:10", "dusk", [TOMAS, MIRA, VOSS],
                  B(MIRA, "He's worth more alive than anything you could have done to him.", "talk", "medium", when="voss_taken"),
                  B(VOSS, "You'll find, Ms Castell, that I am worth a great deal in every condition.", "sit_talk", "close", when="voss_taken"),
                  B(MIRA, "Was that for her?", "talk_sad", "medium", when="voss_dead"),
                  B(TOMAS, "I don't know who it was for.", "grieve", "close", when="voss_dead"),
                  R(IRIS, "Tomas? Tomas, can you hear me? Thank God."),
                  R(IRIS, "Sallow's loading everything left in dry dock nine onto the Pelican. Tonight, in the surge."),
                  R(IRIS, "Brask is opening the storm barrier to get her out before Calloway's warrant. Come home."),
                  B(TOMAS, "Iris. Brask was Voss's man. Brask chose the stairs.", "phone", "close"),
                  R(IRIS, "Then come home and make him answer for it.", mood="angry"),
                  B(TOMAS, None, "look_around", "wide", hold=2.5)),
            ],
        },
        "talks": {
            "voss": [S("mission", "Voss's study · 20:40", "dusk", [TOMAS, VOSS],
                       B(VOSS, "Mr Hale. You came out of the sea. Orlen always did have a soft heart.", "talk", "medium"),
                       B(TOMAS, "You knew my name.", "listen", "close"),
                       B(VOSS, "I knew your wife's. An engineer who reads load tables. A rare and inconvenient woman.", "talk", "close"),
                       B(TOMAS, "Sallow sent them up her stairs.", "talk_angry", "close"),
                       B(VOSS, "Victor wanted her quiet. Victor wanted everyone quiet. Anton wanted her gone, and Anton works for me.", "talk", "close"),
                       B(VOSS, "I didn't stop him. I want to be honest with you about that. It was efficient.", "talk", "close"),
                       B(TOMAS, None, "grieve", "close", hold=2.5),
                       CHOICE("The gun is in your hand. Voss doesn't look away.",
                              "\"You're coming back to Calder. You'll say that in a courtroom.\"", "voss_taken",
                              "Pull the trigger.", "voss_dead"),
                       B(VOSS, "You'll never get me off this island.", "talk", "close", when="voss_taken"),
                       B(TOMAS, "Watch me.", "talk_angry", "close", when="voss_taken"),
                       C("A single shot, out over the water.", 3.5, when="voss_dead"))],
        },
    }


# ---------------------------------------------------------------- the chapters that change
def revise(base):
    """The base chapters, renumbered, with the scenes the expansion needs."""
    old = {m["n"]: copy.deepcopy(m) for m in base["missions"]}
    for m in old.values():
        m.setdefault("kind", "stealth")

    # 12 The Tail: the confession ends in a choice
    tail = old[11]
    tail["cutscenes"]["outro"][-1]["beats"] += [
        CHOICE("Iris is waiting for you to say something.",
               "\"You'll finish this with me. Then you'll answer for it.\"", "kept_iris",
               "\"Get me to Luca. After that, I never want to see you again.\"", "cut_iris"),
        B(IRIS, "Then I'll answer for it. Go. He's on crane forty.", "talk_sad", "close", when="kept_iris"),
        B(IRIS, "That's fair. That's more than fair. He's on crane forty. Go.", "listen_sad", "close", when="cut_iris"),
    ]

    # 13 Crane Forty: combat is allowed, and Luca has news
    crane = old[12]
    crane["kind"] = "combat"
    crane["cutscenes"]["outro"][-1]["beats"] += [
        B(LUCA, "You tried to tell me at the market. I should have listened.", "talk_sad", "close", when="luca_pushed"),
        B(LUCA, "You let me lie to you at the market. You shouldn't have, Tom.", "talk_sad", "close", when="luca_trusted"),
        B(LUCA, "Tom. Brask's men were talking on the quay. The Corvina sails at midnight.", "talk_nervous", "close"),
        B(LUCA, "There's a kid in her forward hold. Customs uniform.", "talk_nervous", "close"),
        B(TOMAS, "Daniel.", "talk", "close"),
        B(LUCA, "You're going on that ship, aren't you.", "talk_sad", "two"),
    ]

    # 14 The Marrow Line: board her, and stay aboard
    marrow = old[13]
    marrow["synopsis"] = ("The rifles and Daniel Okafor are aboard the Corvina at anchor, waiting for the storm. "
                          "Tomas boards from the water to copy her manifest -- and doesn't get off.")
    marrow["objective"] = "Copy the Corvina's manifest on the bridge, find where Daniel is held, and get into the forward hold before she sails."
    marrow["twist"] = "She sails with Tomas still aboard."
    marrow["cutscenes"] = {
        "intro": [
            S("pier", "Calder roads · 23:30", "rain", [TOMAS, IRIS],
              C("Calder roads. The Corvina rides at anchor.", 3.5),
              B(IRIS, "He's on that ship. My son is on that ship.", "talk_sad", "medium"),
              B(TOMAS, "Then so am I.", "talk", "close"),
              B(IRIS, "If she sails with you aboard, I can't reach you. Nobody can.", "talk_nervous", "close"),
              B(TOMAS, "Nobody could reach Nadia either.", "talk_sad", "close"),
              B(IRIS, "I'm not doing this to be forgiven.", "listen_sad", "close", when="kept_iris"),
              B(TOMAS, "I know. Neither am I.", "talk", "close", when="kept_iris"),
              B(IRIS, "When this is done you'll never see me again. You said so. I'm holding you to it.", "talk_sad", "close", when="cut_iris"),
              B(TOMAS, "Good.", "talk", "close", when="cut_iris"),
              B(IRIS, "Swim quietly, Tomas.", "talk", "two")),
        ],
        "outro": [
            S("ship_hold", "The Corvina, forward hold · 00:40", "rain", [TOMAS],
              C("00:40. The Corvina weighs anchor.", 3.5),
              B(TOMAS, None, "crouch", "wide", hold=2.0),
              R(IRIS, "Tomas, she's moving. She's moving -- get off, get off now --", mood="afraid"),
              B(TOMAS, "He isn't here, Iris. They moved him aft.", "phone", "close", mood="whisper"),
              R(IRIS, "Tomas --"),
              B(TOMAS, "I'll bring him home.", "phone", "close", mood="whisper"),
              B(TOMAS, None, "crouch", "close", hold=2.5)),
            S("ship_deck", "The Corvina · 01:15", "storm", [ORLEN],
              C("Calder falls away astern.", 3.0),
              B(ORLEN, "Storm's coming in off the cape. We'll run before it. Double the lashings on the forward stack.", "talk", "medium"),
              B(ORLEN, None, "look_around", "wide", hold=2.5)),
        ],
    }

    # 20 Storm Wall: coming home
    storm = old[14]
    storm["kind"] = "combat"
    storm["cutscenes"]["intro"] = [
        S("pier", "Calder · four days later · 00:20", "storm", [TOMAS, RUTH],
          C("Calder. Four days later. The storm came with him.", 4.0),
          B(RUTH, "Mr Hale. You've been busy. The papers in three countries say so.", "talk", "medium"),
          B(TOMAS, "Is it big enough yet?", "talk", "close"),
          B(RUTH, "It's big enough. My warrant's signed at dawn. Brask knows it. He's opening the barrier to get the Pelican out on the surge.", "talk", "close"),
          B(RUTH, "I'd like him alive and talking, if it's all the same to you.", "talk", "close"),
          B(TOMAS, "It isn't all the same to me.", "talk_angry", "close"),
          B(RUTH, "I know. That's why I'm asking.", "talk", "two")),
    ] + storm["cutscenes"]["intro"][1:] if len(storm["cutscenes"]["intro"]) > 1 else [
        S("pier", "Calder · four days later · 00:20", "storm", [TOMAS, RUTH],
          C("Calder. Four days later. The storm came with him.", 4.0),
          B(RUTH, "Mr Hale. You've been busy. The papers in three countries say so.", "talk", "medium"),
          B(TOMAS, "Is it big enough yet?", "talk", "close"),
          B(RUTH, "It's big enough. My warrant's signed at dawn. Brask knows it. He's opening the barrier to get the Pelican out on the surge.", "talk", "close"),
          B(RUTH, "I'd like him alive and talking, if it's all the same to you.", "talk", "close"),
          B(TOMAS, "It isn't all the same to me.", "talk_angry", "close"),
          B(RUTH, "I know. That's why I'm asking.", "talk", "two")),
    ]

    # 21 Slack Water: the last choice
    last = old[15]
    office = last["cutscenes"]["outro"][0]
    beats = [b for b in office["beats"] if b.get("who") != "caption"]
    office["beats"] = beats + [
        B(SALLOW, None, "nervous", "close", hold=1.5),
        CHOICE("Sallow is standing by the open window. The archive is safe. Calloway is on the stairs.",
               "\"Calloway's on the stairs, Victor. Walk down to her.\"", "mercy",
               "\"It's a long way down. Slack water. Nothing's pulling.\"", "revenge"),
        B(SALLOW, "You could have, you know. Nobody would have blamed you.", "talk", "close", when="mercy"),
        B(TOMAS, "I would.", "talk_sad", "close", when="mercy"),
        C("04:50. Slack water.", 3.0, when="mercy"),
        B(SALLOW, None, "nervous", "close", hold=2.0, when="revenge"),
        C("04:50.", 2.5, when="revenge"),
    ]
    last["cutscenes"]["outro"].insert(1, S("corridor", "Harbour Authority tower, the stairwell · 05:05", "storm", [TOMAS, RUTH],
        B(RUTH, "He's in the car. He asked for his lawyer and a glass of water. In that order.", "talk", "medium", when="mercy"),
        B(TOMAS, "Brask?", "talk", "close", when="mercy"),
        B(RUTH, "Talking. Twelve hours and he hasn't stopped. You did that.", "talk", "close", when="mercy"),
        B(RUTH, "He went out of the window, Mr Hale. That's what I'll write. He jumped.", "talk", "medium", when="revenge"),
        B(TOMAS, "Ruth --", "talk_sad", "close", when="revenge"),
        B(RUTH, "That's what I'll write. Don't ever make me say it to anyone else.", "talk_sad", "close", when="revenge"),
        B(TOMAS, None, "grieve", "wide", hold=2.5)))
    return old


def epilogue():
    return [
        S("visiting", "Calder women's prison · six weeks later", "clear", [TOMAS, IRIS],
          C("Six weeks later.", 3.0),
          B(IRIS, "You came. You said I'd answer for it. You didn't say I'd answer for it alone.", "sit_talk", "medium", when="kept_iris"),
          B(TOMAS, "I'm still not going to forgive you.", "sit", "close", when="kept_iris"),
          B(IRIS, "Good. Somebody should hold on to it. It shouldn't just be me.", "sit_talk", "close", when="kept_iris"),
          B(IRIS, "You said never.", "sit_talk", "medium", when="cut_iris"),
          B(TOMAS, "Daniel asked me to come. He said you'd want to know how it ended.", "sit", "close", when="cut_iris"),
          B(IRIS, "Then tell me, and then you can keep your word.", "sit_talk", "close", when="cut_iris"),
          B(IRIS, "He rang me from a café three hundred miles away. I have never heard anything so beautiful in my life.", "sit_talk", "close", when="daniel_called", mood="warm"),
          B(IRIS, "He walked through the door on a Tuesday. I thought I was seeing a ghost. I made him tea.", "sit_talk", "close", when="daniel_waits", mood="warm"),
          B(IRIS, "Halden Voss has been in a witness box for eleven days. The papers can't print it fast enough.", "sit_talk", "close", when="voss_taken"),
          B(IRIS, "Isla Morrow's up for sale. Nobody's asking why.", "sit_talk", "close", when="voss_dead"),
          B(TOMAS, None, "sit", "close", hold=2.0),
          B(IRIS, "The Lantern Office is yours, if you want it. Two rooms. No budget.", "sit_talk", "close"),
          B(TOMAS, "I'll think about it.", "sit", "two")),
        S("safehouse", "The Lantern Office · Tanner Street · 09:00", "clear", [TOMAS],
          B(TOMAS, None, "documents", "wide", hold=3.0),
          B(TOMAS, "Lantern Office.", "phone", "close"),
          B(TOMAS, None, "phone", "close", hold=2.5),
          B(TOMAS, "Tell me everything. From the beginning.", "phone", "close"),
          if_="mercy"),
        S("ferry", "The morning ferry, leaving Calder · 07:30", "dawn", [TOMAS],
          C("He didn't stay.", 3.0),
          B(TOMAS, None, "look_around", "wide", hold=3.0),
          R(MIRA, "There's a desk at the paper, if you want it. Nobody reads us. You'd fit right in."),
          B(TOMAS, "Save me the desk.", "phone", "close"),
          if_="revenge"),
        dict(S("pier", "Harrow quay · 04:50", "dawn", [TOMAS],
               C("04:50.", 2.5),
               B(TOMAS, None, "phone", "wide", hold=3.0),
               R(NADIA, "Hey. It's me. Call me back. Whatever you're doing.", mood="warm"),
               B(TOMAS, "Slack water.", "phone", "close"),
               B(TOMAS, "Nothing's pulling.", "talk_sad", "close"),
               B(TOMAS, None, "grieve", "wide", hold=4.0),
               C("SLACK WATER", 5.0)), outfit="civilian"),
    ]


def expand(base):
    story = copy.deepcopy(base)
    for k in ("protagonist", "handler", "antagonist"):
        story[k]["voice"] = VOICES[story[k]["name"]]
    for p in story["cast"]:
        p["voice"] = VOICES[p["name"]]
        if p["name"] == BRASK:
            p["role"] = "Sallow's head of security -- who answers to someone else"
    for p in NEW_CAST:
        story["cast"].append(dict(p, voice=VOICES[p["name"]]))
    story["arc"]["wound"] = ("Nadia is killed off screen in chapter 9, when the Marrow Line's men find the safe flat during a "
                             "blackout Tomas is sent into across the city; a voicemail is all he has left of her.")
    story["arc"]["turn"] = ("The safe flat was given up from inside: Iris traded its address for her son's freedom. "
                            "And the man who chose the stairs was never Sallow: it was Brask, who answers to the arms broker who owns them all.")
    story["arc"]["cost"] = ("To end it Tomas must hand his brother to the police, sail with the guns to a country he has never "
                            "seen, and decide -- twice, with a gun in his hand -- what kind of man Nadia married.")
    story["acts"] = [
        {"name": "Act I — The setup", "summary": base["acts"][0]["summary"]},
        {"name": "Act II — The wound", "summary": ("The case grows teeth and Luca lies to his face. Sallow answers with a blackout, "
                                                    "a safe flat and a phone that keeps ringing. Grief becomes a hunt, and the hunt leads back to Iris.")},
        {"name": "Act III — The voyage", "summary": ("The guns sail and Tomas goes with them: a freighter going down in a gale, a white "
                                                      "town for sale, a train over the mountains, and the island of the man who owns the line.")},
        {"name": "Act IV — Slack water", "summary": ("Home with the proof, in the worst storm of the year: the barrier, the tower, "
                                                      "and the last minutes between tides.")},
    ]
    old = revise(base)
    renumber = {1: 1, 2: 2, 3: 3, 4: 4, 5: 6, 6: 7, 7: 8, 8: 9, 9: 10, 10: 11, 11: 12, 12: 13, 13: 14, 14: 20, 15: 21}
    chapters = {}
    for o, n in renumber.items():
        m = old[o]
        m["n"] = n
        chapters[n] = m
    for m in (harrow_market(), open_water(), salvadra(), white_city(), varga_pass(), isla_morrow()):
        chapters[m["n"]] = m
    story["missions"] = [chapters[n] for n in sorted(chapters)]
    story["epilogue"] = epilogue()
    # if_ -> "if" on scenes (a Python keyword as a key)
    for s in story["epilogue"]:
        if "if_" in s:
            s["if"] = s.pop("if_")
    story["logline"] = ("A night-shift operative exposing the harbour commissioner who is selling his port to arms smugglers "
                        "follows the guns across the sea -- and learns the truth will cost him everyone he loves.")
    return story


def main():
    src, out = sys.argv[1], sys.argv[2]
    base = json.load(open(src, encoding="utf-8"))
    story = expand(base)
    json.dump(story, open(out, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    lines = 0
    for s in story["prologue"] + story["epilogue"]:
        lines += sum(1 for b in s["beats"] if b.get("line") and b["who"] not in ("caption", "choice"))
    for m in story["missions"]:
        for slot in ("intro", "outro"):
            lines += sum(1 for s in m["cutscenes"][slot] for b in s["beats"] if b.get("line") and b["who"] not in ("caption", "choice"))
        for scenes in m.get("talks", {}).values():
            lines += sum(1 for s in scenes for b in s["beats"] if b.get("line") and b["who"] not in ("caption", "choice"))
    print(f"wrote {out}: {len(story['missions'])} chapters, {lines} spoken lines, {len(story['cast']) + 3} people")


if __name__ == "__main__":
    main()
