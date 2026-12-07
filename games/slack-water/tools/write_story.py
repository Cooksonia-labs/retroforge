"""Slack Water -- the story, written as Quovel's story.json.

Run:  python3 -I write_story.py <out.json>

Everything a cinematic Quovel story needs: the people (and who they look
like), the arc, the acts, fifteen missions, and every cutscene as scenes of
beats the engine directs. Kept as Python only so the beats read like a script.
"""
import json
import sys

TOMAS, IRIS, SALLOW = "Tomas Hale", "Iris Okafor", "Victor Sallow"
NADIA, LUCA, BRASK, RUSK, RUTH, DANIEL = (
    "Nadia Hale", "Luca Hale", "Anton Brask", "Dima Rusk", "Ruth Calloway", "Daniel Okafor")


def S(stage, time, weather, cast, *beats):
    return {"stage": stage, "time": time, "weather": weather, "cast": list(cast), "beats": list(beats)}


def B(who, line=None, do="talk", shot="auto", radio=False, hold=None):
    b = {"who": who, "line": line, "do": do, "shot": shot}
    if radio:
        b["radio"] = True
    if hold is not None:
        b["hold"] = hold
    return b


def C(text, hold=3.5):
    return {"who": "caption", "line": text, "do": "idle", "shot": "wide", "hold": hold}


def R(who, line):
    """A voice on the radio: heard, not seen."""
    return B(who, line, do="idle", shot="auto", radio=True)


story = {
    "title": "Slack Water",
    "logline": ("A night-shift operative exposing the harbour commissioner who is selling Calder's port "
                "to smugglers learns that the truth will cost him everyone he loves."),
    "protagonist": {
        "name": TOMAS, "role": "former navy clearance diver, now a deniable night operative for the Lantern Office",
        "want": "to get his wife's evidence into a courtroom before Victor Sallow buries it -- and her with it",
        "look": "operative", "civilian": "man_dark_jacket",
    },
    "handler": {"name": IRIS, "role": "runs the Lantern Office from two rooms over a laundrette; once a customs investigator",
                "look": "woman_dark_suit"},
    "antagonist": {
        "name": SALLOW, "role": "Harbour Commissioner of Calder",
        "motive": ("Calder is dying; he believes selling the port's blind spots to the Marrow Line keeps it alive, "
                   "and that the city owes him for every year he has held it together"),
        "look": "man_grey_vest",
    },
    "cast": [
        {"name": NADIA, "role": "Tomas's wife; the port's structural engineer, who found the forged manifests",
         "look": "woman_leather_jacket"},
        {"name": LUCA, "role": "Tomas's younger brother, a crane operator in debt to the wrong people",
         "look": "man_red_henley"},
        {"name": BRASK, "role": "Sallow's head of security", "look": "security_beret"},
        {"name": RUSK, "role": "the Marrow Line's paymaster in Calder", "look": "man_tweed"},
        {"name": RUTH, "role": "detective inspector, Calder police; honest, tired, outnumbered",
         "look": "woman_pinstripe"},
        {"name": DANIEL, "role": "Iris's son, a junior customs officer jailed on a charge Sallow wrote",
         "look": "man_navy_tshirt"},
    ],
    "arc": {
        "bond": ("Tomas and Nadia, a marriage held together by one promise -- to call each other at slack water, "
                 "the still minutes between tides -- and Tomas and Luca, the brother he has been rescuing since they were boys."),
        "wound": ("Nadia is killed off screen in mission 8, when Sallow's men find the safehouse during a blackout "
                  "Tomas is sent into across the city; a voicemail is all he has left of her."),
        "turn": ("The safehouse was given up from inside: Iris traded its address for her son's freedom, so Tomas "
                 "has been taking orders from the woman who cost him his wife."),
        "cost": ("To put Sallow on the record Tomas must hand his own brother to the police as the man who loaded the "
                 "guns -- and keep working beside Iris, because without her there is no case."),
    },
    "acts": [
        {"name": "Act I — The setup",
         "summary": ("Tomas steals the port's secrets for Iris one night at a time while Nadia prepares to testify. "
                     "The trail runs from a gate log to the commissioner's own diary -- and ends at a crane log with "
                     "his brother's name on it.")},
        {"name": "Act II — The turn",
         "summary": ("The case grows teeth and Luca lies to his face. Sallow answers with a blackout, a safehouse and "
                     "a phone that keeps ringing. Grief becomes a hunt, and the hunt leads back to Iris.")},
        {"name": "Act III — The reckoning",
         "summary": ("With the people he has left -- a brother he cannot trust and a handler he cannot forgive -- "
                     "Tomas takes the Marrow Line's ship, the storm wall and finally Sallow himself, and pays for it.")},
    ],
}

# ---------------------------------------------------------------- prologue
story["prologue"] = [
    S("apartment", "Calder · Fenwick Street · 23:20", "rain", [TOMAS, NADIA],
      C("Calder. A port city that stays awake for the ships.", 4.0),
      B(NADIA, "Forty containers a week, Tom. Weighed, sealed, signed off. Never scanned. Not one.", "sit_talk", "medium"),
      B(TOMAS, "And who have you told?", "listen", "over"),
      B(NADIA, "You. And a woman called Iris Okafor, who says she used to be customs.", "sit_talk", "close"),
      B(TOMAS, "Used to be is the part that worries me.", "thoughtful", "close"),
      B(NADIA, "She needs someone who can get into places at night. I told her I was married to one.", "sit_talk", "medium"),
      B(TOMAS, "You told her that.", "shrug", "close"),
      B(NADIA, "Before I could stop myself. You don't have to say yes.", "sit_talk", "close"),
      B(TOMAS, "Luca works those cranes.", "talk_sad", "medium"),
      B(NADIA, "Then help me make sure he isn't standing under one when it falls.", "sit_talk", "close"),
      B(TOMAS, None, "look_around", "wide", hold=2.5),
      B(TOMAS, "Slack water's at ten past four.", "talk", "close"),
      B(NADIA, "Call me then. Whatever you're doing.", "sit_talk", "close"),
      B(TOMAS, "Whatever I'm doing.", "talk", "two")),
    S("safehouse", "The Lantern Office · Tanner Street · 23:55", "rain", [TOMAS, IRIS],
      C("The Lantern Office. Two rooms above a laundrette, and no budget.", 4.0),
      B(IRIS, "Your wife writes a very polite letter for someone accusing a harbour commissioner of selling his own port.", "documents", "medium"),
      B(TOMAS, "She's a polite person. I'm the other kind.", "talk", "close"),
      B(IRIS, "Victor Sallow runs the harbour board, the harbour police and half the council. If he hears her name, no court in Calder will hear her.", "talk", "close"),
      B(TOMAS, "So he doesn't hear it.", "listen", "over"),
      B(IRIS, "No badge. No backup. No record. If you're caught you're a burglar, and I have never met you.", "talk_angry", "close"),
      B(TOMAS, "And if I'm not caught?", "listen", "close"),
      B(IRIS, "Then in a few weeks your wife walks into a courtroom with enough to keep her alive. It's the only deal I can offer. It isn't a good one.", "thoughtful", "close"),
      B(TOMAS, "It's the only one anyone's offered her.", "talk_sad", "two"),
      B(IRIS, "Gate four, tonight. The dispatcher keeps a log Sallow forgot to delete. Stay in the dark, Mr Hale.", "talk", "medium")),
]

# ---------------------------------------------------------------- missions
M = []


def mission(n, title, setting, synopsis, objective, twist, intro, outro):
    M.append({"n": n, "title": title, "setting": setting, "synopsis": synopsis, "objective": objective,
              "twist": twist, "cutscenes": {"intro": intro, "outro": outro}})


mission(1, "Night Shift", "Calder container terminal, gate 4 · 01:40 · rain",
        ("Tomas's first night for the Lantern Office: across a terminal lit like a stage to the dispatcher's hut, "
         "where a gate log records every container that left without a scan."),
        "Copy the gate log from the dispatcher's terminal and leave by the rail gate.",
        "The unscanned releases were signed off under the Harbour Commissioner's own code.",
        [S("mission", "Calder container terminal · gate 4 · 01:40", "rain", [TOMAS],
           C("Calder container terminal · gate 4 · 01:40", 3.0),
           R(IRIS, "Lamps are your enemy tonight. Every light in that yard is a witness."),
           B(TOMAS, "How many guards?", "crouch", "close"),
           R(IRIS, "Four. Bored, wet, and paid by the hour. Keep them that way."),
           B(TOMAS, None, "crouch", "wide", hold=2.0))],
        [S("dock", "Rail gate · 02:31", "rain", [TOMAS],
           R(IRIS, "Read it to me."),
           B(TOMAS, "Thirty-eight releases this month with no scan. Every one signed with the same code. S-one.", "crouch", "close"),
           R(IRIS, "S-one is the Harbour Commissioner."),
           B(TOMAS, "He signs for them himself?", "crouch", "close"),
           R(IRIS, "He doesn't think anyone reads the log. Go home, Mr Hale. You did well."),
           B(TOMAS, None, "look_around", "wide", hold=1.5)),
         S("apartment", "Fenwick Street · 04:10", "clear", [TOMAS, NADIA],
           B(NADIA, "Ten past four. You're home.", "talk", "medium"),
           B(TOMAS, "I said I'd call.", "talk", "close"),
           B(NADIA, "This is better than calling.", "talk", "close"),
           B(TOMAS, "It's him. Sallow. His own code on every one.", "talk_sad", "two"),
           B(NADIA, "Then it's real.", "listen_sad", "close"),
           B(NADIA, "I kept hoping I was bad at maths.", "talk_sad", "close"))])

mission(2, "Weighbridge", "The truck weighbridge on the north road · 02:20 · rain",
        ("A weighbridge that always reads the same weight, whatever is on it. Two patrols cross the yard and a "
         "gatehouse guard sits with his back to the culvert."),
        "Take the tampered calibration chip from the weighbridge office and leave by the culvert.",
        "The chip was fitted by a contractor the harbour board pays through a company that does not exist.",
        [S("mission", "North road weighbridge · 02:20", "rain", [TOMAS],
           C("North road weighbridge · 02:20", 3.0),
           R(IRIS, "Nadia says the scale reads twenty-two tonnes for every truck. Empty or full. Somebody fitted a chip."),
           B(TOMAS, "Patrols?", "crouch", "close"),
           R(IRIS, "Two. They cross in the middle of the yard. Learn the gap, then use it."),
           R(IRIS, "The man in the gatehouse watches the road, not the culvert behind him.")),
         ],
        [S("safehouse", "Tanner Street · 03:40", "rain", [TOMAS, IRIS],
           B(IRIS, "Halvorsen Calibration Services. Registered office is a postbox. Paid by the harbour board, signed by Sallow's deputy.", "documents", "medium"),
           B(TOMAS, "So it's not one man.", "listen", "over"),
           B(IRIS, "It's never one man. It's one man and everyone who owes him.", "talk", "close"),
           B(TOMAS, "Nadia wants to go to the police.", "talk", "close"),
           B(IRIS, "The harbour police? They'd lose it by lunchtime. The city police would lose it by tea.", "talk_angry", "close"),
           B(IRIS, "There is one inspector I'd trust with a library book. Ruth Calloway. Not yet. We need his diary.", "thoughtful", "medium"))])

mission(3, "Glass Floor", "Harbour Authority tower, 31st floor · 23:50 · storm",
        ("Sallow's floor of the Harbour Authority tower: open-plan glass, a view of the whole port and cameras that "
         "sweep it. His diary lives on a server in the records room."),
        "Copy Sallow's diary from the records-room server and leave by the service lift.",
        "One meeting repeats every week in the diary: 'D.R. -- slack water'.",
        [S("rooftop", "Harbour Authority tower · roof · 23:50", "storm", [TOMAS],
           C("Harbour Authority tower · 31st floor · 23:50", 3.0),
           R(IRIS, "Cameras on this floor. They sweep. Time them, or put a pellet through the lens."),
           B(TOMAS, "He keeps his diary on a server?", "crouch", "close"),
           R(IRIS, "He trusts machines more than secretaries. Machines don't have husbands."),
           B(TOMAS, None, "look_around", "wide", hold=2.0))],
        [S("office", "Sallow's office · 00:42", "storm", [SALLOW, BRASK],
           C("Thirty-one floors up, someone else is working late.", 3.5),
           B(SALLOW, "The records room logged a session at twelve-thirty.", "talk", "medium"),
           B(BRASK, "Cleaners, sir. I checked.", "listen", "over"),
           B(SALLOW, "Cleaners don't log in, Anton.", "talk_angry", "close"),
           B(BRASK, "I'll pull the camera footage.", "nervous", "close"),
           B(SALLOW, "Do. And send a car past Mrs Hale's house. Quietly. I like to know who's awake at night.", "thoughtful", "close"),
           B(BRASK, None, "nervous", "two", hold=1.5)),
         S("safehouse", "Tanner Street · 01:30", "rain", [TOMAS, IRIS],
           B(IRIS, "Every Thursday, the same entry. D.R. Slack water.", "documents", "medium"),
           B(TOMAS, "That's a diver's word.", "listen", "close"),
           B(IRIS, "It's also when the harbour is quietest. D.R. is Dima Rusk. He pays for the Marrow Line in this city.", "talk", "close"),
           B(TOMAS, "Slack water. Nadia and I...", "talk_sad", "close"),
           B(IRIS, "I know. Go home to her.", "talk", "two"))])

mission(4, "Dry Dock Nine", "Dry dock 9, the old shipyard · 03:10 · rain",
        ("The containers are loaded at night from dry dock nine, where every door is locked and the crane log is "
         "kept on paper so nothing can be deleted."),
        "Pick your way into the dock office and take the crane loading log, then leave by the slipway.",
        "The log names the crane operator who loaded every unscanned container: Luca Hale.",
        [S("mission", "Dry dock 9 · 03:10", "rain", [TOMAS],
           C("Dry dock 9 · the old shipyard · 03:10", 3.0),
           R(IRIS, "Everything here is locked. Rusk doesn't trust the people he pays."),
           B(TOMAS, "Then he's smarter than he looks.", "crouch", "close"),
           R(IRIS, "The crane log is paper. Paper can't be wiped. Bring me the book."))],
        [S("dock", "Slipway · 04:02", "rain", [TOMAS],
           B(TOMAS, None, "documents", "close", hold=2.5),
           R(IRIS, "Tomas? Read me the operator."),
           B(TOMAS, None, "grieve", "close", hold=2.5),
           R(IRIS, "Tomas."),
           B(TOMAS, "It's my brother.", "talk_sad", "close"),
           R(IRIS, "I'm sorry."),
           B(TOMAS, "Don't tell Nadia. Let me.", "talk_sad", "medium")),
         S("apartment", "Fenwick Street · 05:15", "clear", [TOMAS, NADIA],
           B(NADIA, "You didn't call.", "talk", "medium"),
           B(TOMAS, "Luca loaded them. All of them.", "talk_sad", "close"),
           B(NADIA, None, "listen_sad", "close", hold=2.0),
           B(NADIA, "He might not know what was in them.", "talk_sad", "close"),
           B(TOMAS, "He knows. He's known for months. He's been paying off that car with it.", "talk_angry", "close"),
           B(NADIA, "If I testify, they'll ask me who loaded the crane.", "talk_nervous", "close"),
           B(TOMAS, "Then don't testify.", "talk_angry", "close"),
           B(NADIA, "You don't mean that.", "deny", "close"),
           B(TOMAS, None, "grieve", "two", hold=2.0),
           B(TOMAS, "No. I don't.", "talk_sad", "close"))])

mission(5, "The Paymaster", "Harrow fish market cold store · 04:00 · rain",
        ("Dima Rusk counts the Marrow Line's money in the back of a fish market before the traders arrive. He is a "
         "careful man with careful guards, and his ledger never leaves his coat."),
        "Knock out Dima Rusk without raising the market, take his ledger, and leave by the quay.",
        "Rusk's ledger lists payments to Luca -- and one entry marked 'insurance: the engineer'.",
        [S("mission", "Harrow fish market · 04:00", "rain", [TOMAS],
           C("Harrow fish market · cold store · 04:00", 3.0),
           R(IRIS, "Rusk. Grey hair, tweed, never sits with his back to a door. Put him down quietly."),
           B(TOMAS, "And the ledger?", "crouch", "close"),
           R(IRIS, "Inside coat pocket. He sleeps with it, they say. Tonight he'll sleep with you standing over him."))],
        [S("dock", "Harrow quay · 05:20", "rain", [TOMAS, LUCA],
           C("Harrow quay · the end of a night shift", 3.0),
           B(LUCA, "Tom? What are you doing down here at this hour?", "talk", "medium"),
           B(TOMAS, "I could ask you the same.", "talk", "over"),
           B(LUCA, "Shift ended. Some of us work for a living.", "shrug", "close"),
           B(TOMAS, "Who do you load for, Luca?", "talk", "close"),
           B(LUCA, "The port. Same as always.", "deny", "close"),
           B(TOMAS, "Dima Rusk paid you eleven thousand this year. I've got the book.", "talk_angry", "close"),
           B(LUCA, None, "nervous", "close", hold=2.0),
           B(LUCA, "It's fish. It's tax. Everybody down here does a bit on the side.", "talk_nervous", "close"),
           B(TOMAS, "It isn't fish.", "talk_angry", "close"),
           B(LUCA, "Then I don't want to know what it is. Stay out of it, Tom. For once in your life, stay out of something.", "talk_angry", "medium"),
           B(TOMAS, None, "grieve", "wide", hold=2.0)),
         S("safehouse", "Tanner Street · 06:10", "clear", [TOMAS, IRIS],
           B(IRIS, "One more line in his ledger. 'Insurance -- the engineer.' Paid to Anton Brask.", "documents", "close"),
           B(TOMAS, "The engineer.", "listen", "close"),
           B(IRIS, "There's only one engineer on that list.", "talk", "close"),
           B(TOMAS, "Then she doesn't go home tonight.", "talk_angry", "two"))])

mission(6, "Cold Chain", "Polar Freight refrigerated warehouse · 02:30 · clear",
        ("Rusk's people know their paymaster was robbed and the warehouse is full of searchers. Anyone Tomas puts "
         "down has to be carried out of the light before the next patrol finds them."),
        "Copy the refrigeration company's shipping records from the office terminal and leave by the loading bay. Leave no one where they will be found.",
        "Sallow's security has a list of 'risks'. Nadia's name is at the top of it.",
        [S("mission", "Polar Freight · 02:30", "clear", [TOMAS],
           C("Polar Freight · refrigerated warehouse · 02:30", 3.0),
           R(IRIS, "They know someone took the ledger. They're searching everything."),
           B(TOMAS, "Then they'll find whoever I put down.", "crouch", "close"),
           R(IRIS, "Not if you carry them. Out of the light, out of the way. A body in the light is an alarm."))],
        [S("safehouse", "A flat on Lisle Row · 05:00", "rain", [TOMAS, NADIA, IRIS],
           C("A safe flat on Lisle Row. One window, one door, one lamp.", 3.5),
           B(IRIS, "Three days. Maybe four. Then Calloway takes your statement and we put you somewhere better.", "talk", "medium"),
           B(NADIA, "It has a kettle. I've lived in worse.", "shrug", "medium"),
           B(IRIS, "I'll give you the room.", "walk", "wide"),
           B(NADIA, "You look like you haven't slept since September.", "talk", "close"),
           B(TOMAS, "I sleep. In the afternoons. Like a vampire.", "talk", "close"),
           B(NADIA, "Come here.", "talk", "two"),
           B(TOMAS, "I should have said no to her. In the kitchen. I should have said no.", "talk_sad", "close"),
           B(NADIA, "Then I'd have done it alone. And you'd have followed me anyway, badly, in a stolen boat.", "talk", "close"),
           B(TOMAS, None, "listen_sad", "close", hold=2.0),
           B(NADIA, "Slack water's at ten to five tomorrow. Call me.", "talk", "close"),
           B(TOMAS, "Whatever I'm doing.", "talk_sad", "two"))])

mission(7, "Lamplighters", "Calder rail sidings · 01:15 · rain",
        ("The unscanned containers sit on siding three waiting for a night train. The yard is flooded with light "
         "for exactly this reason. Tomas has a pellet gun and a lot of lamps to put out."),
        "Reach siding three and take the seal from the Marrow Line container, then leave by the culvert.",
        "The container holds rifles, crated as machine parts, bound for the Marrow Line.",
        [S("mission", "Calder rail sidings · 01:15", "rain", [TOMAS],
           C("Calder rail sidings · 01:15", 3.0),
           R(IRIS, "They lit this yard like a football pitch. There's no dark route to siding three."),
           B(TOMAS, "Then I'll make one.", "crouch", "close"),
           R(IRIS, "Every lamp you break makes noise. Break the right ones."))],
        [S("rooftop", "A water tower above the sidings · 02:40", "rain", [TOMAS],
           B(TOMAS, None, "crouch", "wide", hold=2.0),
           R(IRIS, "What's in the crate?"),
           B(TOMAS, "Rifles. Packed as pump housings. Hundreds of them.", "crouch", "close"),
           R(IRIS, "Then this isn't smuggling any more. It's a war somewhere else, shipped from here.")),
         S("rooftop", "The same water tower · 04:49", "rain", [TOMAS, NADIA],
           C("04:49. One minute to slack water.", 3.0),
           B(TOMAS, "You're early.", "phone", "close"),
           R(NADIA, "You're late. It's raining on your side too, I can hear it."),
           B(TOMAS, "It's always raining on my side.", "phone", "close"),
           R(NADIA, "Iris brought me a chocolate bar and a crossword. I think she likes me."),
           B(TOMAS, "Everybody likes you. That's the problem with you.", "phone", "close"),
           R(NADIA, "Come and see me tomorrow. Bring a better crossword."),
           B(TOMAS, "Tomorrow.", "phone", "close"),
           R(NADIA, "Tom. Whatever happens with Luca. He's still yours. You don't get to stop being his brother."),
           B(TOMAS, None, "phone", "close", hold=2.0),
           B(TOMAS, "Goodnight, Nadia.", "phone", "wide"))])

mission(8, "Blackout", "Calder east substation · 00:40 · storm",
        ("Half of east Calder has gone dark in the storm, and Iris sends Tomas to the substation to prove it was "
         "switched off by hand. Inside there is no light at all -- only night vision and a draining battery."),
        "Copy the switching log from the substation control room and leave by the cable trench.",
        "The blackout was cover. While Tomas was in the dark, Sallow's men found the safe flat. Nadia is dead.",
        [S("mission", "East substation · 00:40", "storm", [TOMAS],
           C("Calder east substation · 00:40", 3.0),
           R(IRIS, "East Calder's been dark for forty minutes. The grid company says storm. I say someone threw a switch."),
           B(TOMAS, "Lisle Row is east Calder.", "crouch", "close"),
           R(IRIS, "I have two people on her door. Prove the switch and we hang it on him. Your goggles have a battery. Don't waste it."),
           B(TOMAS, None, "crouch", "wide", hold=1.5))],
        [S("mission", "Cable trench · 02:05", "storm", [TOMAS],
           B(TOMAS, "Iris. The breakers were thrown at eleven fifty-eight. By hand. I've got it.", "phone", "close"),
           B(TOMAS, None, "phone", "close", hold=2.5),
           B(TOMAS, "Iris?", "phone", "close"),
           R(IRIS, "Tomas. Where are you."),
           B(TOMAS, "What's happened.", "phone", "close"),
           R(IRIS, "Lisle Row. Somebody came in during the blackout. I'm so sorry. I am so sorry."),
           B(TOMAS, None, "grieve", "wide", hold=3.0)),
         S("corridor", "Calder Infirmary · basement · 04:30", "clear", [TOMAS, RUTH],
           C("Calder Infirmary · 04:30", 3.0),
           B(RUTH, "Mr Hale. I'm Inspector Calloway. I'm sorry to ask you to do this.", "talk", "medium"),
           B(TOMAS, None, "grieve", "close", hold=2.5),
           B(TOMAS, "It's her.", "talk_sad", "close"),
           B(RUTH, "Her phone wasn't with her. Her bag, her coat, her purse. Not her phone.", "talk", "close"),
           B(TOMAS, "Where is it.", "talk", "close"),
           B(RUTH, "Logged into evidence at central. Which means, in this city, it has about a day before it goes missing.", "talk_sad", "close"),
           B(RUTH, "I didn't tell you that.", "listen", "two"),
           B(TOMAS, None, "grieve", "close", hold=3.0)),
         S("apartment", "Fenwick Street · 04:50", "clear", [TOMAS],
           C("04:50. Slack water.", 3.0),
           B(TOMAS, None, "grieve", "wide", hold=4.0),
           B(TOMAS, None, "sit", "close", hold=4.0))])

mission(9, "Evidence", "Calder central police, evidence store · 03:30 · rain",
        ("The police evidence store, the night after. Nadia's phone is in a locker behind a door two officers never "
         "leave. Tomas has three noise makers and nothing left to lose."),
        "Take Nadia's phone from the evidence store and leave by the car park.",
        "The phone holds her last voicemail, her copy of the manifests -- and a photo of Iris meeting Anton Brask.",
        [S("cemetery", "Calder north cemetery · 14:00 the day before", "rain", [TOMAS, LUCA, IRIS],
           C("Calder north cemetery.", 3.5),
           B(TOMAS, None, "umbrella", "wide", hold=4.0),
           B(LUCA, "Tom.", "umbrella", "medium"),
           B(TOMAS, "You came.", "umbrella", "close"),
           B(LUCA, "She was the only one in this family who ever told me I was any good at anything.", "talk_sad", "close"),
           B(TOMAS, "Who did you tell, Luca. About her.", "talk_angry", "close"),
           B(LUCA, "Nobody. I swear to God, nobody. I didn't even know where she was.", "deny", "close"),
           B(TOMAS, None, "grieve", "close", hold=2.0),
           B(LUCA, "I'm sorry. I'm so sorry.", "talk_sad", "two"),
           B(IRIS, "Tomas. When you're ready. Not before.", "umbrella", "wide")),
         S("mission", "Central police · 03:30", "rain", [TOMAS],
           R(IRIS, "Two officers on the evidence door. They won't move for anything quiet."),
           B(TOMAS, "Then I'll be loud somewhere else.", "crouch", "close"),
           R(IRIS, "Tomas. We can still do this another way."),
           B(TOMAS, "There isn't another way. There's just tonight.", "crouch", "close"))],
        [S("apartment", "Fenwick Street · 05:00", "rain", [TOMAS],
           B(TOMAS, None, "sit", "wide", hold=3.0),
           C("One new voicemail. Received 04:08, the night of the blackout.", 4.0),
           R(NADIA, "Hey. It's me. It's eight minutes past four, so I'm early, which you'll say is a first."),
           R(NADIA, "The power's gone out. The whole street. Iris's men say it's the storm, it's nothing, go back to sleep."),
           R(NADIA, "I was thinking about your dad's boat. You told me slack water was the only time the sea stopped asking you for anything."),
           R(NADIA, "I think that's what we are. Me and you. The bit where nothing's pulling."),
           R(NADIA, "Somebody's on the stairs. It'll be Iris's lot. Call me back. Whatever you're doing."),
           R(NADIA, "I love you. That's... that's all. Bye."),
           B(TOMAS, None, "grieve", "close", hold=5.0),
           C("There is one more file on the phone. A photograph, taken from a car.", 3.5),
           B(TOMAS, None, "sit_talk", "close", hold=3.0))])

mission(10, "Searchlights", "Kell Point shipbreakers' yard · 02:00 · rain",
        ("The photo shows Iris getting out of Anton Brask's car at Kell Point, where the Marrow Line cuts up old "
         "ships. Tomas goes without telling her. Brask's men walk the yard with flashlights."),
        "Copy Brask's phone records from the yard office and leave by the beach.",
        "The safehouse address was sent to Brask from the Lantern Office's own line, the night Nadia died.",
        [S("pier", "Kell Point · 02:00", "rain", [TOMAS],
           C("Kell Point shipbreakers' yard · 02:00", 3.0),
           B(TOMAS, "Iris. I'm going off comms tonight.", "phone", "close"),
           R(IRIS, "Tomas, wait. Where are you going?"),
           B(TOMAS, None, "phone", "close", hold=2.0),
           B(TOMAS, None, "crouch", "wide", hold=2.0))],
        [S("pier", "The beach below Kell Point · 03:30", "rain", [TOMAS],
           B(TOMAS, None, "documents", "close", hold=3.0),
           C("23:41, the night of the blackout. From: Lantern Office. To: A. Brask. '14 Lisle Row, second floor.'", 5.0),
           B(TOMAS, None, "grieve", "wide", hold=4.0),
           B(TOMAS, "No.", "talk_sad", "close"),
           B(TOMAS, None, "grieve", "close", hold=3.0))])

mission(11, "The Tail", "Calder old town, the night market to the ferry steps · 22:30 · clear",
        ("Iris has a meeting tonight she hasn't told Tomas about. He follows her through the night market to see "
         "who she meets -- without losing her, and without her ever knowing he is there."),
        "Tail Iris Okafor through the market to her meeting without losing her or being seen, then leave by the ferry steps.",
        "Iris meets no one. She comes to the ferry steps to be found, because she knew he would follow her.",
        [S("mission", "The night market · 22:30", "clear", [TOMAS],
           C("Calder old town · the night market · 22:30", 3.0),
           B(TOMAS, None, "look_around", "wide", hold=2.0),
           B(TOMAS, "She taught me how to do this. Every trick I know, she knows.", "crouch", "close"),
           B(TOMAS, "Stay back. Stay dark. Don't lose her.", "crouch", "close"))],
        [S("rooftop", "The ferry steps · 23:40", "rain", [TOMAS, IRIS],
           B(IRIS, "You can come out. I've known since the fish stall.", "talk", "medium"),
           B(TOMAS, "You sent them her address.", "talk_angry", "close"),
           B(IRIS, "Yes.", "listen_sad", "close"),
           B(TOMAS, "Say why.", "talk_angry", "close"),
           B(IRIS, "Daniel. My son. Six weeks ago he was arrested at work with rifles in his locker that he had never seen.", "talk_sad", "close"),
           B(IRIS, "Brask came to my door the same night. An address for my son's life. That was the price.", "talk_sad", "close"),
           B(IRIS, "He swore they would only move her. Frighten her. Lose the evidence. He swore.", "talk_sad", "close"),
           B(TOMAS, "And you believed him.", "talk_angry", "close"),
           B(IRIS, "I needed to.", "grieve", "close"),
           B(TOMAS, None, "grieve", "wide", hold=3.0),
           B(IRIS, "Sallow still has my son. He'll have your brother next. You can hate me and still need me, Tomas. Most people manage both.", "talk", "close"),
           B(TOMAS, "Where's Luca.", "talk", "close"),
           B(IRIS, "On his crane. Brask is going to clean up everyone who loaded those guns. Tonight.", "talk_nervous", "close"))])

mission(12, "Crane Forty", "Container crane 40, Calder terminal · 03:00 · storm",
        ("Brask's men are already on the terminal and the alarm is already up. Tomas has to get to the top of crane "
         "forty, get his brother down, and get out by the water stairs before Brask closes the terminal."),
        "Reach Luca at the foot of crane forty, then escape by the water stairs before the clock runs out.",
        "Luca chooses his brother: he will testify that he loaded the rifles, and on whose orders.",
        [S("crane", "Crane forty · the cab · 03:00", "storm", [LUCA],
           C("Crane forty · forty metres up · 03:00", 3.0),
           B(LUCA, None, "nervous", "wide", hold=2.0),
           B(LUCA, "Come on, come on, pick up...", "phone", "close"),
           R(TOMAS, "I'm here. Look down."),
           B(LUCA, "There are men on the quay, Tom. With torches. They're not ours.", "phone", "close"),
           R(TOMAS, "Get to the bottom of the ladder. Don't run until I tell you.")),
         S("mission", "Calder terminal · 03:02", "storm", [TOMAS],
           R(IRIS, "Brask has the gates. The whole terminal's on alert. You have minutes, not hours."),
           B(TOMAS, "Then stop talking.", "crouch", "close"))],
        [S("dock", "The water stairs · 03:20", "storm", [TOMAS, LUCA],
           B(LUCA, None, "nervous", "wide", hold=2.0),
           B(LUCA, "They were going to kill me. Brask. For loading a crane.", "talk_nervous", "close"),
           B(TOMAS, "For knowing what was in it.", "talk", "close"),
           B(LUCA, "Was it them? Nadia? Was it them?", "talk_sad", "close"),
           B(TOMAS, "Yes.", "talk_sad", "close"),
           B(LUCA, None, "grieve", "close", hold=3.0),
           B(LUCA, "What do you need.", "talk_sad", "close"),
           B(TOMAS, "A witness. Under his own name. In a courtroom. You know what that does to you.", "talk", "close"),
           B(LUCA, "It puts me in prison.", "listen_sad", "close"),
           B(TOMAS, "Probably.", "talk_sad", "close"),
           B(LUCA, "She'd have done it.", "talk", "close"),
           B(LUCA, "OK. OK. I'll do it.", "talk_sad", "two"))])

mission(13, "The Marrow Line", "The freighter Corvina, at anchor in the roads · 02:40 · rain",
        ("The rifles are aboard the Corvina, waiting for the storm. So is Daniel Okafor, moved there from his cell "
         "the night Iris confessed. Tomas boards from the water."),
        "Free Daniel Okafor from the Corvina's hold, copy the ship's cargo manifest from the bridge, and leave by the stern ladder.",
        "With her son free, Iris gives Ruth Calloway everything the Lantern Office has -- including her own confession.",
        [S("pier", "Calder roads · 02:30", "rain", [TOMAS, IRIS],
           C("Calder roads · the freighter Corvina · 02:30", 3.0),
           B(IRIS, "He's in the forward hold. They moved him the night I told you. Sallow knew I'd break.", "talk_nervous", "medium"),
           B(TOMAS, "I'm not doing this for you.", "talk", "close"),
           B(IRIS, "I know.", "listen_sad", "close"),
           B(TOMAS, "I'm doing it because he didn't do anything. Somebody in this city should get to go home.", "talk", "close"),
           B(IRIS, None, "grieve", "close", hold=2.0))],
        [S("dock", "Harrow quay · 04:40", "clear", [TOMAS, IRIS, DANIEL],
           B(DANIEL, "Mum.", "talk_sad", "medium"),
           B(IRIS, None, "grieve", "close", hold=3.0),
           B(IRIS, "Thank you.", "talk_sad", "close"),
           B(TOMAS, "Don't.", "deny", "close"),
           B(IRIS, "Ruth Calloway has everything now. The Lantern files. Daniel's statement. Mine.", "talk", "close"),
           B(TOMAS, "Yours.", "listen", "close"),
           B(IRIS, "I gave him the address. The court should hear that from me, not from you.", "talk_sad", "close"),
           B(TOMAS, None, "look_around", "wide", hold=2.0),
           B(TOMAS, "The Corvina's still got the rifles. Sallow will sail her out under the storm.", "talk", "medium"))])

mission(14, "Storm Wall", "Calder flood barrier control station · 01:00 · storm",
        ("The storm surge closes the flood barrier tonight -- unless Sallow opens it to let the Corvina out. Brask "
         "holds the control station himself. Lock the barrier shut and the ship stays in Calder with its cargo."),
        "Take down Anton Brask, lock the storm barrier closed from the control terminal, and leave by the sea wall.",
        "With Brask down and the ship trapped, Sallow runs for his tower to burn the archive.",
        [S("mission", "Flood barrier control · 01:00", "storm", [TOMAS],
           C("Calder flood barrier · control station · 01:00", 3.0),
           R(RUTH, "Mr Hale. Ruth Calloway. Iris gave me this frequency, God help me."),
           B(TOMAS, "Inspector.", "crouch", "close"),
           R(RUTH, "I can't get a warrant for the barrier before dawn. If that ship leaves, every rifle on it leaves with it."),
           B(TOMAS, "Then it doesn't leave.", "crouch", "close"),
           R(RUTH, "Brask is in there himself. I'd like him alive and talking, if it's all the same to you."))],
        [S("office", "Sallow's office · 02:15", "storm", [SALLOW],
           B(SALLOW, None, "phone", "medium", hold=2.0),
           B(SALLOW, "Anton? Anton.", "phone", "close"),
           B(SALLOW, None, "thoughtful", "wide", hold=2.5),
           B(SALLOW, "Then we do it the old way. Fire takes everything.", "talk", "close")),
         S("dock", "The sea wall · 02:20", "storm", [TOMAS, LUCA],
           B(LUCA, "Calloway's people have the ship. They've got the crates.", "talk", "medium"),
           B(TOMAS, "And Sallow?", "listen", "close"),
           B(LUCA, "Going up his tower with a can of petrol, they think. Every record in that building.", "talk_nervous", "close"),
           B(TOMAS, "Slack water's at ten to five.", "talk", "close"),
           B(LUCA, "Tom, you don't have to.", "talk_sad", "close"),
           B(TOMAS, "I know. That's what makes it mine.", "talk", "two"))])

mission(15, "Slack Water", "Harbour Authority tower, the top floor · 04:20 · storm",
        ("The storm at its worst, the tower half-dark, and Victor Sallow alone at the top of it with the archive "
         "and a can of petrol. Every guard he has left stands between him and the stairs."),
        "Take down Victor Sallow in his office, copy the harbour archive before it burns, and leave by the roof.",
        None,
        [S("rooftop", "Harbour Authority tower · 04:20", "storm", [TOMAS],
           C("Harbour Authority tower · the top floor · 04:20", 3.0),
           R(IRIS, "Every guard he has left is on those floors. One alarm and he lights it."),
           B(TOMAS, "One alarm.", "crouch", "close"),
           R(IRIS, "Tomas. For what it's worth, from me. Go and finish it."),
           B(TOMAS, None, "crouch", "wide", hold=2.0))],
        [S("office", "Sallow's office · 04:49", "storm", [TOMAS, SALLOW],
           B(SALLOW, "You'd be the husband.", "talk", "medium"),
           B(TOMAS, "I'd be the husband.", "talk", "close"),
           B(SALLOW, "This city was dying when I took it. No ships, no work, no future. I gave it twenty more years.", "talk", "close"),
           B(TOMAS, "You sold it.", "talk_angry", "close"),
           B(SALLOW, "I rented it. Briefly. To people who pay. Your wife never understood what keeps the lights on.", "talk", "close"),
           B(TOMAS, "You turned them off. To get to her.", "talk_angry", "close"),
           B(SALLOW, "I asked for her evidence, Mr Hale. What Brask's men did on those stairs was not a thing I asked for.", "deny", "close"),
           B(TOMAS, "That's the only thing you've said tonight I believe. It doesn't help.", "talk_sad", "close"),
           B(SALLOW, None, "nervous", "two", hold=2.0),
           C("04:50. Slack water.", 3.0)),
         S("pier", "Harrow quay · 05:30", "dawn", [TOMAS, LUCA, RUTH],
           B(RUTH, "Luca Hale. You don't have to say anything. But it may harm your defence if you do not mention...", "talk", "medium"),
           B(LUCA, "I know. I'm coming.", "talk", "close"),
           B(LUCA, "Tom.", "talk_sad", "close"),
           B(TOMAS, None, "grieve", "close", hold=2.0),
           B(LUCA, "She was right about you. You don't stop being my brother.", "talk_sad", "close"),
           B(TOMAS, "No. I don't.", "talk_sad", "two"),
           B(RUTH, "I'll look after him, Mr Hale. As much as anybody can.", "talk", "medium"),
           B(TOMAS, None, "grieve", "wide", hold=3.0))])

story["missions"] = M

# ---------------------------------------------------------------- epilogue
story["epilogue"] = [
    S("safehouse", "Tanner Street · six weeks later", "clear", [TOMAS, IRIS],
      B(IRIS, "Sallow pleads tomorrow. Luca's statement and Nadia's manifests are the case. Mine is the footnote.", "documents", "medium"),
      B(TOMAS, "What happens to you?", "listen", "close"),
      B(IRIS, "Two years, perhaps three. Daniel says he'll visit. He's a better person than either of his parents.", "talk_sad", "close"),
      B(TOMAS, "I'm not going to forgive you, Iris.", "talk", "close"),
      B(IRIS, "Good. Somebody should hold on to it. It shouldn't just be me.", "listen_sad", "close"),
      B(TOMAS, None, "look_around", "wide", hold=2.0),
      B(IRIS, "The Lantern Office is yours, if you want it. Two rooms. No budget.", "talk", "close"),
      B(TOMAS, "I'll think about it.", "talk", "two")),
    dict(S("pier", "Harrow quay · 04:50", "dawn", [TOMAS],
      C("04:50.", 2.5),
      B(TOMAS, None, "phone", "wide", hold=3.0),
      R(NADIA, "Hey. It's me. Call me back. Whatever you're doing."),
      B(TOMAS, "Slack water.", "phone", "close"),
      B(TOMAS, "Nothing's pulling.", "talk_sad", "close"),
      B(TOMAS, None, "grieve", "wide", hold=4.0),
      C("SLACK WATER", 5.0)), outfit="civilian"),
]

if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "story.json"
    with open(out, "w", encoding="utf8") as f:
        json.dump(story, f, ensure_ascii=False, indent=1)
    lines = sum(1 for s in story["prologue"] + story["epilogue"] for b in s["beats"] if b["line"])
    for m in M:
        for slot in ("intro", "outro"):
            lines += sum(1 for s in m["cutscenes"][slot] for b in s["beats"] if b["line"])
    print(f"wrote {out}: {len(M)} missions, {lines} lines")
