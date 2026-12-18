"""Orca's documented per-profile customization, used only in the CI session."""

import orca.debug
import orca.settings

# Keep the real Speech Dispatcher backend. Line buffering lets the driver
# observe speech generated after each checkpoint, without changing its content.
orca.debug.debugFile.reconfigure(line_buffering=True)
orca.settings.enableSpeech = True
orca.settings.enableBraille = False
orca.settings.enableKeyEcho = False
orca.settings.enableEchoByCharacter = False
orca.settings.enableEchoByWord = False
orca.settings.enableEchoBySentence = False
# Start in the user-controlled mode so page-load reading cannot move
# the cursor as the first control receives focus.
orca.settings.sayAllOnLoad = False
