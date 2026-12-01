"""What Tale serves, across every genre, rotating.

Sources are legal only: public-domain books from Standard Ebooks (clean, proofread editions of Project Gutenberg texts)
and stories written fresh by the model. Nothing comes from shadow libraries (Z-Library and the like distribute
copyrighted books without permission).

`gr` is the book's or story's average rating on Goodreads (0-5), written down by hand, rounded to a tenth.
Goodreads has no public API any more and its terms forbid scraping, so these are curated, approximate values.
Stories written by the model have no Goodreads rating and are ranked on the other four metrics.
"""

# The short-story slot rotates through these, one genre a day (weights in library/preferences.json).
GENRES = ["Sci-fi", "Fantasy", "Mystery", "Horror", "Romance", "Adventure", "Humor", "Literary"]

# ───────── serials: one instalment (~1,800 words, 8 minutes) a day, one book at a time ─────────
# "se" is the Standard Ebooks path; "path#id" means one long story inside a collection.
SERIALS = [
    # sci-fi
    dict(se="h-g-wells/the-time-machine", title="The Time Machine", author="H. G. Wells", year=1895, genre="Sci-fi", gr=3.9),
    dict(se="e-m-forster/short-fiction#the-machine-stops", title="The Machine Stops", author="E. M. Forster", year=1909, genre="Sci-fi", gr=4.1),
    dict(se="h-g-wells/the-war-of-the-worlds", title="The War of the Worlds", author="H. G. Wells", year=1898, genre="Sci-fi", gr=3.8),
    dict(se="edgar-rice-burroughs/a-princess-of-mars", title="A Princess of Mars", author="Edgar Rice Burroughs", year=1912, genre="Sci-fi", gr=3.8),
    dict(se="mary-shelley/frankenstein", title="Frankenstein", author="Mary Shelley", year=1818, genre="Sci-fi", gr=3.9),
    dict(se="h-g-wells/the-invisible-man", title="The Invisible Man", author="H. G. Wells", year=1897, genre="Sci-fi", gr=3.6),
    # fantasy
    dict(se="l-frank-baum/the-wonderful-wizard-of-oz", title="The Wonderful Wizard of Oz", author="L. Frank Baum", year=1900, genre="Fantasy", gr=4.0),
    dict(se="lewis-carroll/alices-adventures-in-wonderland/john-tenniel", title="Alice’s Adventures in Wonderland", author="Lewis Carroll", year=1865, genre="Fantasy", gr=4.0),
    dict(se="lord-dunsany/the-king-of-elflands-daughter", title="The King of Elfland’s Daughter", author="Lord Dunsany", year=1924, genre="Fantasy", gr=3.9),
    dict(se="george-macdonald/the-princess-and-the-goblin", title="The Princess and the Goblin", author="George MacDonald", year=1872, genre="Fantasy", gr=4.0),
    dict(se="kenneth-grahame/the-wind-in-the-willows", title="The Wind in the Willows", author="Kenneth Grahame", year=1908, genre="Fantasy", gr=4.0),
    # mystery
    dict(se="arthur-conan-doyle/the-hound-of-the-baskervilles", title="The Hound of the Baskervilles", author="Arthur Conan Doyle", year=1902, genre="Mystery", gr=4.1),
    dict(se="agatha-christie/the-mysterious-affair-at-styles", title="The Mysterious Affair at Styles", author="Agatha Christie", year=1920, genre="Mystery", gr=4.0),
    dict(se="arthur-conan-doyle/the-adventures-of-sherlock-holmes#the-redheaded-league", title="The Red-Headed League", author="Arthur Conan Doyle", year=1891, genre="Mystery", gr=4.2),
    dict(se="arthur-conan-doyle/the-adventures-of-sherlock-holmes#a-scandal-in-bohemia", title="A Scandal in Bohemia", author="Arthur Conan Doyle", year=1891, genre="Mystery", gr=4.2),
    dict(se="arthur-conan-doyle/the-adventures-of-sherlock-holmes#the-adventure-of-the-speckled-band", title="The Speckled Band", author="Arthur Conan Doyle", year=1892, genre="Mystery", gr=4.3),
    # horror
    dict(se="robert-louis-stevenson/the-strange-case-of-dr-jekyll-and-mr-hyde", title="Strange Case of Dr Jekyll and Mr Hyde", author="Robert Louis Stevenson", year=1886, genre="Horror", gr=3.8),
    dict(se="oscar-wilde/the-picture-of-dorian-gray", title="The Picture of Dorian Gray", author="Oscar Wilde", year=1890, genre="Horror", gr=4.1),
    dict(se="henry-james/the-turn-of-the-screw", title="The Turn of the Screw", author="Henry James", year=1898, genre="Horror", gr=3.4),
    # romance
    dict(se="l-m-montgomery/the-blue-castle", title="The Blue Castle", author="L. M. Montgomery", year=1926, genre="Romance", gr=4.3),
    dict(se="jane-austen/persuasion", title="Persuasion", author="Jane Austen", year=1817, genre="Romance", gr=4.1),
    dict(se="elizabeth-von-arnim/the-enchanted-april", title="The Enchanted April", author="Elizabeth von Arnim", year=1922, genre="Romance", gr=3.9),
    dict(se="e-m-forster/a-room-with-a-view", title="A Room with a View", author="E. M. Forster", year=1908, genre="Romance", gr=3.9),
    dict(se="jane-austen/pride-and-prejudice", title="Pride and Prejudice", author="Jane Austen", year=1813, genre="Romance", gr=4.3),
    # adventure
    dict(se="jules-verne/around-the-world-in-eighty-days/george-makepeace-towle", title="Around the World in Eighty Days", author="Jules Verne", year=1872, genre="Adventure", gr=3.9),
    dict(se="robert-louis-stevenson/treasure-island", title="Treasure Island", author="Robert Louis Stevenson", year=1883, genre="Adventure", gr=3.8),
    dict(se="arthur-conan-doyle/the-lost-world", title="The Lost World", author="Arthur Conan Doyle", year=1912, genre="Adventure", gr=3.8),
    # humor
    dict(se="jerome-k-jerome/three-men-in-a-boat", title="Three Men in a Boat", author="Jerome K. Jerome", year=1889, genre="Humor", gr=3.9),
    # literary
    dict(se="f-scott-fitzgerald/the-great-gatsby", title="The Great Gatsby", author="F. Scott Fitzgerald", year=1925, genre="Literary", gr=3.9),
    dict(se="edith-wharton/ethan-frome", title="Ethan Frome", author="Edith Wharton", year=1911, genre="Literary", gr=3.4),
]
SERIAL_MAX_WORDS = 125_000          # longer books (Dracula, Jane Eyre) would take months a day at a time

# ───────── classic short stories, read in one sitting (800-6,500 words) ─────────
# collection -> author and {story id: (genre, Goodreads)}
SHORTS = [
    dict(se="h-g-wells/short-fiction", author="H. G. Wells", items={
        "the-star": ("Sci-fi", 3.9), "the-new-accelerator": ("Sci-fi", 3.8), "the-sea-raiders": ("Sci-fi", 3.6),
        "aepyornis-island": ("Adventure", 3.7), "the-flowering-of-the-strange-orchid": ("Horror", 3.6),
        "the-stolen-bacillus": ("Sci-fi", 3.6), "the-valley-of-spiders": ("Horror", 3.5),
        "the-magic-shop": ("Fantasy", 3.9), "the-truth-about-pyecraft": ("Humor", 3.7),
        "the-man-who-could-work-miracles": ("Fantasy", 3.9), "the-crystal-egg": ("Sci-fi", 3.7)}),
    dict(se="edgar-allan-poe/short-fiction", author="Edgar Allan Poe", items={
        "the-telltale-heart": ("Horror", 4.1), "the-cask-of-amontillado": ("Horror", 4.0),
        "the-masque-of-the-red-death": ("Horror", 4.0), "the-black-cat": ("Horror", 4.0),
        "the-pit-and-the-pendulum": ("Horror", 4.0), "the-oval-portrait": ("Horror", 3.8), "hop-frog": ("Horror", 3.9),
        "the-facts-in-the-case-of-m-valdemar": ("Horror", 3.8), "ms-found-in-a-bottle": ("Adventure", 3.7),
        "thou-art-the-man": ("Mystery", 3.5), "never-bet-the-devil-your-head": ("Humor", 3.5)}),
    dict(se="h-p-lovecraft/short-fiction", author="H. P. Lovecraft", items={
        "dagon": ("Horror", 3.9), "the-outsider": ("Horror", 4.0), "the-music-of-erich-zann": ("Horror", 4.0),
        "pickmans-model": ("Horror", 4.0), "the-cats-of-ulthar": ("Fantasy", 4.0), "cool-air": ("Horror", 3.9),
        "from-beyond": ("Sci-fi", 3.8), "the-white-ship": ("Fantasy", 3.8), "the-silver-key": ("Fantasy", 3.8)}),
    dict(se="m-r-james/short-fiction", author="M. R. James", items={
        "lost-hearts": ("Horror", 3.8), "the-mezzotint": ("Horror", 3.9), "the-ash-tree": ("Horror", 3.8),
        "count-magnus": ("Horror", 3.9), "a-school-story": ("Horror", 3.7), "the-haunted-dolls-house": ("Horror", 3.8)}),
    dict(se="lord-dunsany/the-book-of-wonder/sidney-h-sime", author="Lord Dunsany", items={
        "the-hoard-of-the-gibbelins": ("Fantasy", 4.0), "distressing-tale-of-thangobrind-the-jeweller": ("Fantasy", 4.0),
        "the-bride-of-the-man-horse": ("Fantasy", 3.9), "chu-bu-and-sheemish": ("Humor", 3.9),
        "the-quest-of-the-queens-tears": ("Fantasy", 3.9), "the-wonderful-window": ("Fantasy", 3.9),
        "miss-cubbidge-and-the-dragon-of-romance": ("Fantasy", 3.9), "the-loot-of-bombasharna": ("Adventure", 3.8)}),
    dict(se="e-m-forster/short-fiction", author="E. M. Forster", items={
        "the-celestial-omnibus": ("Fantasy", 3.8), "the-other-side-of-the-hedge": ("Fantasy", 3.8),
        "the-story-of-the-siren": ("Fantasy", 3.7), "the-road-from-colonus": ("Literary", 3.6)}),
    dict(se="g-k-chesterton/the-innocence-of-father-brown", author="G. K. Chesterton", items={
        "the-invisible-man": ("Mystery", 4.0), "the-hammer-of-god": ("Mystery", 4.0), "the-flying-stars": ("Mystery", 3.8),
        "the-eye-of-apollo": ("Mystery", 3.7), "the-three-tools-of-death": ("Mystery", 3.8), "the-honour-of-israel-gow": ("Mystery", 3.8)}),
    dict(se="kate-chopin/short-fiction", author="Kate Chopin", items={
        "the-dream-of-an-hour": ("Literary", 4.0), "desirees-baby": ("Literary", 4.1), "a-respectable-woman": ("Romance", 3.8),
        "regret": ("Literary", 3.8), "at-the-cadian-ball": ("Romance", 3.7), "love-on-the-bon-dieu": ("Romance", 3.7),
        "a-lady-of-bayou-st-john": ("Romance", 3.6)}),
    dict(se="o-henry/short-fiction", author="O. Henry", items={
        "the-gift-of-the-magi": ("Romance", 4.2), "the-last-leaf": ("Literary", 4.2), "the-ransom-of-red-chief": ("Humor", 4.1),
        "after-twenty-years": ("Mystery", 4.0), "a-retrieved-reformation": ("Mystery", 4.0), "the-cop-and-the-anthem": ("Humor", 3.9),
        "hearts-and-hands": ("Romance", 3.9), "the-furnished-room": ("Literary", 3.8), "a-municipal-report": ("Literary", 3.9),
        "the-romance-of-a-busy-broker": ("Romance", 3.9), "springtime-a-la-carte": ("Romance", 3.9)}),
    dict(se="saki/short-fiction", author="Saki", items={
        "the-open-window": ("Humor", 4.1), "tobermory": ("Humor", 4.0), "sredni-vashtar": ("Horror", 4.0),
        "the-interlopers": ("Literary", 4.0), "mrs-packletides-tiger": ("Humor", 3.9), "the-unrest-cure": ("Humor", 3.9),
        "the-schartz-metterklume-method": ("Humor", 3.9), "esme": ("Humor", 3.8), "filboid-studge": ("Humor", 3.8),
        "gabriel-ernest": ("Horror", 3.8), "the-storyteller": ("Humor", 4.0), "the-lumber-room": ("Literary", 3.9)}),
    dict(se="p-g-wodehouse/short-fiction", author="P. G. Wodehouse", items={
        "the-man-with-two-left-feet": ("Romance", 3.8), "bill-the-bloodhound": ("Humor", 3.8), "absent-treatment": ("Humor", 3.8),
        "the-man-upstairs": ("Romance", 3.8), "pots-o-money": ("Humor", 3.7), "the-good-angel": ("Humor", 3.7),
        "the-romance-of-an-ugly-policeman": ("Romance", 3.7)}),
    dict(se="anton-chekhov/short-fiction/constance-garnett", author="Anton Chekhov", items={
        "the-death-of-a-government-clerk": ("Humor", 3.9), "a-chameleon": ("Humor", 3.9), "misery": ("Literary", 4.1),
        "oysters": ("Literary", 3.9), "the-bet": ("Literary", 4.1), "the-lady-with-the-dog": ("Romance", 3.9),
        "love": ("Romance", 3.7), "a-day-in-the-country": ("Literary", 3.8), "the-darling": ("Literary", 3.9),
        "gooseberries": ("Literary", 3.9)}),
    dict(se="j-sheridan-le-fanu/short-fiction", author="J. Sheridan Le Fanu", items={
        "madam-crowls-ghost": ("Horror", 3.6), "the-child-that-went-with-the-fairies": ("Fantasy", 3.6),
        "the-white-cat-of-drumgunniol": ("Horror", 3.6)}),
    dict(se="washington-irving/the-sketchbook-of-geoffrey-crayon-gent", author="Washington Irving", items={
        "the-spectre-bridegroom": ("Humor", 3.7), "rip-van-winkle": ("Fantasy", 3.8)}),
    dict(se="robert-w-chambers/the-king-in-yellow", author="Robert W. Chambers", items={
        "in-the-court-of-the-dragon": ("Horror", 3.7), "the-street-of-the-four-winds": ("Literary", 3.5)}),
]
SHORT_WORDS = (800, 7200)            # up to about 30 minutes

# ───────── stories written fresh: per genre, ideas that make it fun ─────────
ORIGINALS = {
    "Sci-fi": [
        "a time-travel mix-up with one funny rule and a quietly moving ending",
        "aliens arrive and everyone gets the wrong idea about what they want",
        "a household robot with a big heart and one secret",
        "a tiny crew on a very unglamorous spaceship dealing with one absurd problem",
        "a ship that has flown for two hundred years, and a kid who asks a question nobody has asked",
        "an invention that works exactly as designed, which is the problem",
        "a person meets their other self from a nearby universe, and they disagree about everything small",
    ],
    "Fantasy": [
        "a dragon who has to fill in paperwork to keep its hoard",
        "a witch's apprentice whose one spell keeps working too well",
        "a map that is honest about everything except one place",
        "a small-town baker who can taste people's lies",
        "a quest that fails in the most useful way possible",
        "a ghost who is bad at haunting and good at advice",
    ],
    "Mystery": [
        "a cozy locked-room puzzle in a seaside guesthouse, solved by the least likely guest",
        "a missing painting, three suspects, and a clue everyone walked past",
        "a retired detective, a stolen cake, and a village that knows too much",
        "a crossword setter notices a message hidden in someone else's puzzle",
        "a night-train mystery where the 'victim' turns up at breakfast",
    ],
    "Horror": [
        "a house where the rooms rearrange themselves a little each night (creepy, not gory)",
        "a voicemail from tomorrow, in your own voice",
        "a village that never lets anyone leave, very politely",
        "a babysitter, a baby monitor, and a second voice",
        "a lighthouse keeper's log where the entries start answering back",
        "an old photograph in which someone moves a little closer every day",
    ],
    "Romance": [
        "two rivals forced to share a market stall for one summer",
        "letters left in a library book, answered by a stranger",
        "a second chance at a wedding where both are someone else's plus-one",
        "two people who keep meeting at the same late-night bus stop",
        "a translator falls for the voice of the person she is interpreting",
        "a grumpy lighthouse keeper and a cheerful postal worker on a remote island",
    ],
    "Adventure": [
        "a race across a desert with a broken compass and an honest camel",
        "a treasure map that turns out to lead somewhere better than treasure",
        "a mountain rescue where the rescuer is the one who needs saving",
        "two kids sail a homemade raft down a river to return something lost",
        "a balloon flight that goes very wrong and then very right",
    ],
    "Humor": [
        "an office that accidentally hires a wizard as an accountant",
        "a man who can only tell the truth on Tuesdays",
        "the world's least competent heist, carried out by grandmothers",
        "a talking cat who is deeply unimpressed with its owner's life choices",
        "a wedding speech that keeps going wrong in new ways",
    ],
    "Literary": [
        "an old man teaching his granddaughter to fix a radio, and what is not said",
        "two strangers stuck in a station overnight who change each other a little",
        "a woman returns to her childhood home to sell it and finds a note",
        "a street vendor's one perfect day",
        "a letter written but never sent, and the day it finally is",
    ],
}
