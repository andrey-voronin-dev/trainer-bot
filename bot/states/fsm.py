from aiogram.fsm.state import State, StatesGroup


class WorkoutFSM(StatesGroup):
    waiting_for_session_notes = State()
    waiting_for_exercise_name = State()
    waiting_for_sets = State()
    waiting_for_reps = State()
    waiting_for_weight = State()
    asking_to_add_more = State()


class BodyWeightFSM(StatesGroup):
    waiting_for_weight = State()
