from aiogram.fsm.state import State, StatesGroup


class BodyWeightFSM(StatesGroup):
    waiting_for_weight = State()
