const QUESTIONS=[
  {q:'Which planet is known as the Red Planet?',a:'B',choices:['A. Venus','B. Mars','C. Jupiter','D. Mercury']},
  {q:'What is the capital of Japan?',a:'C',choices:['A. Seoul','B. Beijing','C. Tokyo','D. Bangkok']},
  {q:'How many sides does a hexagon have?',a:'A',choices:['A. 6','B. 5','C. 7','D. 8']},
  {q:'Which ocean is the largest?',a:'D',choices:['A. Indian','B. Arctic','C. Atlantic','D. Pacific']},
  {q:'Which gas do plants absorb from the air?',a:'B',choices:['A. Oxygen','B. Carbon dioxide','C. Nitrogen','D. Hydrogen']},
  {q:'Who wrote the play Romeo and Juliet?',a:'C',choices:['A. Charles Dickens','B. Jane Austen','C. William Shakespeare','D. George Orwell']},
  {q:'What is 12 × 8?',a:'A',choices:['A. 96','B. 88','C. 108','D. 86']},
  {q:'Which country won the 2022 FIFA World Cup?',a:'D',choices:['A. France','B. Brazil','C. Portugal','D. Argentina']},
  {q:'What is the chemical symbol for gold?',a:'B',choices:['A. Ag','B. Au','C. Go','D. Gd']},
  {q:'Which is the fastest land animal?',a:'C',choices:['A. Lion','B. Horse','C. Cheetah','D. Ostrich']},
  {q:'How many minutes are in two hours?',a:'A',choices:['A. 120','B. 100','C. 90','D. 180']},
  {q:'Which continent is the Sahara Desert in?',a:'D',choices:['A. Asia','B. South America','C. Australia','D. Africa']},
  {q:'What is the closest star to Earth?',a:'B',choices:['A. Sirius','B. The Sun','C. Polaris','D. Alpha Centauri']},
  {q:'In computing, what does CPU stand for?',a:'C',choices:['A. Computer Power Utility','B. Central Program Unit','C. Central Processing Unit','D. Core Processing User']},
  {q:'Which sport uses a shuttlecock?',a:'A',choices:['A. Badminton','B. Tennis','C. Cricket','D. Volleyball']}
];
QUESTIONS.push(...[
  {
    "q": "Which country has Cairo as its capital?",
    "a": "B",
    "choices": [
      "A. Kenya",
      "B. Egypt",
      "C. Ghana",
      "D. Morocco"
    ]
  },
  {
    "q": "How many days are in a leap year?",
    "a": "C",
    "choices": [
      "A. 364",
      "B. 365",
      "C. 366",
      "D. 367"
    ]
  },
  {
    "q": "What is the square root of 81?",
    "a": "C",
    "choices": [
      "A. 7",
      "B. 8",
      "C. 9",
      "D. 10"
    ]
  },
  {
    "q": "Which instrument measures temperature?",
    "a": "C",
    "choices": [
      "A. Barometer",
      "B. Compass",
      "C. Thermometer",
      "D. Ruler"
    ]
  },
  {
    "q": "Which planet is closest to the Sun?",
    "a": "D",
    "choices": [
      "A. Venus",
      "B. Mars",
      "C. Earth",
      "D. Mercury"
    ]
  },
  {
    "q": "What is the largest mammal?",
    "a": "B",
    "choices": [
      "A. Elephant",
      "B. Blue whale",
      "C. Giraffe",
      "D. Hippopotamus"
    ]
  },
  {
    "q": "How many players does one football team have on the field at the start of a standard match?",
    "a": "C",
    "choices": [
      "A. 9",
      "B. 10",
      "C. 11",
      "D. 12"
    ]
  },
  {
    "q": "Which language is primarily spoken in Brazil?",
    "a": "B",
    "choices": [
      "A. Spanish",
      "B. Portuguese",
      "C. French",
      "D. Italian"
    ]
  },
  {
    "q": "What is H2O commonly called?",
    "a": "D",
    "choices": [
      "A. Salt",
      "B. Oxygen",
      "C. Hydrogen",
      "D. Water"
    ]
  },
  {
    "q": "Which organ pumps blood around the body?",
    "a": "C",
    "choices": [
      "A. Brain",
      "B. Liver",
      "C. Heart",
      "D. Lung"
    ]
  },
  {
    "q": "Which Nigerian city is the federal capital?",
    "a": "B",
    "choices": [
      "A. Lagos",
      "B. Abuja",
      "C. Kano",
      "D. Ilorin"
    ]
  },
  {
    "q": "What is 15 percent of 200?",
    "a": "C",
    "choices": [
      "A. 15",
      "B. 20",
      "C. 30",
      "D. 40"
    ]
  },
  {
    "q": "Which continent is Argentina in?",
    "a": "C",
    "choices": [
      "A. Europe",
      "B. Asia",
      "C. South America",
      "D. Africa"
    ]
  },
  {
    "q": "What is the opposite of north?",
    "a": "C",
    "choices": [
      "A. East",
      "B. West",
      "C. South",
      "D. Northeast"
    ]
  },
  {
    "q": "How many colours are traditionally named in a rainbow?",
    "a": "C",
    "choices": [
      "A. 5",
      "B. 6",
      "C. 7",
      "D. 8"
    ]
  },
  {
    "q": "Which animal is known for changing its skin colour?",
    "a": "B",
    "choices": [
      "A. Rabbit",
      "B. Chameleon",
      "C. Zebra",
      "D. Horse"
    ]
  },
  {
    "q": "Which metal is liquid at standard room temperature?",
    "a": "C",
    "choices": [
      "A. Iron",
      "B. Copper",
      "C. Mercury",
      "D. Gold"
    ]
  },
  {
    "q": "How many bits are in one byte?",
    "a": "B",
    "choices": [
      "A. 4",
      "B. 8",
      "C. 16",
      "D. 32"
    ]
  },
  {
    "q": "Which country is home to the ancient city of Petra?",
    "a": "C",
    "choices": [
      "A. Greece",
      "B. Egypt",
      "C. Jordan",
      "D. Italy"
    ]
  },
  {
    "q": "What is the currency of Japan?",
    "a": "B",
    "choices": [
      "A. Won",
      "B. Yen",
      "C. Euro",
      "D. Rupee"
    ]
  },
  {
    "q": "What does HTML stand for?",
    "a": "B",
    "choices": [
      "A. HighText Machine Language",
      "B. HyperText Markup Language",
      "C. Hyperlink Text Management Logic",
      "D. Home Tool Markup Language"
    ]
  },
  {
    "q": "Which planet is famous for its prominent rings?",
    "a": "C",
    "choices": [
      "A. Mars",
      "B. Mercury",
      "C. Saturn",
      "D. Venus"
    ]
  },
  {
    "q": "How many degrees are in a right angle?",
    "a": "C",
    "choices": [
      "A. 45",
      "B. 60",
      "C. 90",
      "D. 180"
    ]
  },
  {
    "q": "Which ocean lies east of mainland Africa?",
    "a": "D",
    "choices": [
      "A. Pacific Ocean",
      "B. Atlantic Ocean",
      "C. Arctic Ocean",
      "D. Indian Ocean"
    ]
  },
  {
    "q": "Who painted the Mona Lisa?",
    "a": "B",
    "choices": [
      "A. Pablo Picasso",
      "B. Leonardo da Vinci",
      "C. Vincent van Gogh",
      "D. Michelangelo"
    ]
  },
  {
    "q": "What is the smallest prime number?",
    "a": "C",
    "choices": [
      "A. 0",
      "B. 1",
      "C. 2",
      "D. 3"
    ]
  },
  {
    "q": "Which country has Ottawa as its capital?",
    "a": "B",
    "choices": [
      "A. Australia",
      "B. Canada",
      "C. New Zealand",
      "D. Ireland"
    ]
  },
  {
    "q": "In which sport is a touchdown scored?",
    "a": "B",
    "choices": [
      "A. Basketball",
      "B. American football",
      "C. Tennis",
      "D. Volleyball"
    ]
  },
  {
    "q": "What is the freezing point of pure water at standard atmospheric pressure in degrees Celsius?",
    "a": "A",
    "choices": [
      "A. 0",
      "B. 10",
      "C. 32",
      "D. 100"
    ]
  },
  {
    "q": "Which natural satellite orbits Earth?",
    "a": "C",
    "choices": [
      "A. Titan",
      "B. Europa",
      "C. The Moon",
      "D. Phobos"
    ]
  }
]);
const RIDDLES=[{q:'I have keys but no locks, space but no room, and you can enter but not go inside. What am I?',a:'keyboard'},{q:'What has a face and two hands but no arms or legs?',a:'clock'},{q:'What gets wetter the more it dries?',a:'towel'}];
RIDDLES.push(...[
  {
    "q": "What has many teeth but cannot bite?",
    "a": "comb",
    "aliases": [
      "comb",
      "hair comb"
    ]
  },
  {
    "q": "What must be broken before you can use its contents to cook an omelette?",
    "a": "egg",
    "aliases": [
      "egg"
    ]
  },
  {
    "q": "What has one eye but cannot see and is used for sewing?",
    "a": "needle",
    "aliases": [
      "needle",
      "sewing needle"
    ]
  },
  {
    "q": "What belongs to you but other people use it to address you?",
    "a": "your name",
    "aliases": [
      "name",
      "your name",
      "my name"
    ]
  },
  {
    "q": "What travels around the world while staying in the corner of an envelope?",
    "a": "stamp",
    "aliases": [
      "stamp",
      "postage stamp"
    ]
  },
  {
    "q": "What gets bigger the more earth you take away from it?",
    "a": "hole",
    "aliases": [
      "hole"
    ]
  },
  {
    "q": "What has a neck but no head and can hold a drink?",
    "a": "bottle",
    "aliases": [
      "bottle"
    ]
  },
  {
    "q": "What is full of holes but still holds water for washing?",
    "a": "sponge",
    "aliases": [
      "sponge"
    ]
  },
  {
    "q": "What has a thumb and four fingers but is not alive?",
    "a": "glove",
    "aliases": [
      "glove"
    ]
  },
  {
    "q": "What letter occurs once in minute, twice in moment, and never in thousand years?",
    "a": "M",
    "aliases": [
      "m",
      "letter m"
    ]
  },
  {
    "q": "Which word is spelled incorrectly in every dictionary?",
    "a": "incorrectly",
    "aliases": [
      "incorrectly"
    ]
  },
  {
    "q": "What has cities without houses and rivers without water?",
    "a": "map",
    "aliases": [
      "map"
    ]
  },
  {
    "q": "What has branches but no leaves and stores money?",
    "a": "bank",
    "aliases": [
      "bank"
    ]
  },
  {
    "q": "What has a head and a tail but no body, and is used as money?",
    "a": "coin",
    "aliases": [
      "coin"
    ]
  },
  {
    "q": "What building has many stories, but the stories are on bookshelves?",
    "a": "library",
    "aliases": [
      "library"
    ]
  },
  {
    "q": "What can you catch but not throw, and makes you sneeze?",
    "a": "cold",
    "aliases": [
      "cold",
      "a cold"
    ]
  }
]);
const WORDS=["generator", "computer", "keyboard", "mountain", "elephant", "football", "language", "library", "calendar", "diamond", "airplane", "triangle", "sandwich", "umbrella", "notebook", "telephone", "hospital", "treasure", "dinosaur", "internet", "butterfly", "sunflower", "chocolate", "telescope", "volcano", "journey", "captain", "picture", "country", "freedom", "puzzle", "planet", "orange", "silver", "window", "garden", "forest", "rocket", "bottle", "camera"];
module.exports={QUESTIONS,RIDDLES,WORDS};
