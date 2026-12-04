import * as React from "react";
import { Case } from "../types";
import { PlusIcon, TrashIcon, PencilIcon, CheckCircleIcon } from "./icons";

export interface CaseNote {
  id: string;
  content: string;
  completed?: boolean;
  created_at: string;
}

interface CaseNotesProps {
  caseItem: Case;
  onUpdateNotes: (notes: CaseNote[]) => void;
}

const CaseNotes: React.FC<CaseNotesProps> = ({ caseItem, onUpdateNotes }) => {
  const [isModalOpen, setIsModalOpen] = React.useState(false);
  const [editingNote, setEditingNote] = React.useState<CaseNote | null>(null);
  const [noteToDelete, setNoteToDelete] = React.useState<CaseNote | null>(null);
  const [content, setContent] = React.useState("");

  const notes: CaseNote[] = (caseItem as any).notes || [];

  const handleOpenAdd = () => {
    setEditingNote(null);
    setContent("");
    setIsModalOpen(true);
  };

  const handleOpenEdit = (note: CaseNote) => {
    setEditingNote(note);
    setContent(note.content || "");
    setIsModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;

    if (editingNote) {
      const updated = notes.map((n) =>
        n.id === editingNote.id
          ? { ...n, content: content.trim() }
          : n
      );
      onUpdateNotes(updated);
    } else {
      const newNote: CaseNote = {
        id: Date.now().toString(),
        content: content.trim(),
        completed: false,
        created_at: new Date().toISOString(),
      };
      onUpdateNotes([...notes, newNote]);
    }

    setIsModalOpen(false);
    setContent("");
    setEditingNote(null);
  };

  const handleToggleComplete = (id: string) => {
    const updated = notes.map((n) =>
      n.id === id ? { ...n, completed: !n.completed } : n
    );
    onUpdateNotes(updated);
  };

  const handleRequestDelete = (note: CaseNote) => {
    setNoteToDelete(note);
  };

  const handleConfirmDelete = () => {
    if (!noteToDelete) return;
    onUpdateNotes(notes.filter((n) => n.id !== noteToDelete.id));
    setNoteToDelete(null);
  };

  return (
    <div className="p-4 bg-gray-50 rounded-lg space-y-4">
      <div className="flex justify-between items-center">
        <h3 className="text-lg font-semibold text-gray-800">ملاحظات القضية</h3>
        <button
          onClick={handleOpenAdd}
          className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 transition-colors text-sm shadow-sm"
        >
          <PlusIcon className="w-5 h-5" />
          <span>ملاحظة جديدة</span>
        </button>
      </div>

      {notes.length === 0 ? (
        <p className="text-sm text-gray-500 text-center py-8">لا توجد ملاحظات مضافة لهذه القضية حالياً</p>
      ) : (
        <div className="space-y-3">
          {notes.map((note) => (
            <div
              key={note.id}
              className={`bg-white p-4 rounded-xl border border-gray-200 shadow-xs flex flex-col justify-between gap-3 hover:shadow-md transition-shadow ${note.completed ? "opacity-60 bg-gray-50" : ""}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex-grow">
                  <p className={`text-sm whitespace-pre-wrap leading-relaxed ${note.completed ? "line-through text-gray-400" : "text-gray-700"}`}>
                    {note.content}
                  </p>
                </div>
                <button
                  onClick={() => handleToggleComplete(note.id)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors flex-shrink-0"
                  style={{
                    backgroundColor: note.completed ? "#f0fdf4" : "#f9fafb",
                    borderColor: note.completed ? "#86efac" : "#d1d5db",
                    color: note.completed ? "#166534" : "#4b5563",
                  }}
                  title="تغيير حالة إتمام الملاحظة"
                >
                  <CheckCircleIcon className={`w-4 h-4 ${note.completed ? "text-green-600" : "text-gray-400"}`} />
                  <span>{note.completed ? "تم الإتمام" : "إتمام الملاحظة"}</span>
                </button>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-gray-100 text-xs text-gray-400">
                <span>{new Date(note.created_at).toLocaleDateString("ar-SA")}</span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => handleOpenEdit(note)}
                    className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-md transition-colors"
                    title="تعديل الملاحظة"
                  >
                    <PencilIcon className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRequestDelete(note)}
                    className="p-1.5 text-gray-500 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                    title="حذف الملاحظة"
                  >
                    <TrashIcon className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {isModalOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 animate-fade-in" dir="rtl">
            <h3 className="text-xl font-bold text-gray-800 mb-4">
              {editingNote ? "تعديل الملاحظة" : "إضافة ملاحظة جديدة للقضية"}
            </h3>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  محتوى الملاحظة <span className="text-red-500">*</span>
                </label>
                <textarea
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="اكتب تفاصيل الملاحظة هنا..."
                  rows={4}
                  required
                  className="w-full p-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:outline-none"
                ></textarea>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 font-medium text-sm transition-colors"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium text-sm shadow-sm transition-colors"
                >
                  حفظ الملاحظة
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {noteToDelete && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
          onClick={() => setNoteToDelete(null)}
        >
          <div
            className="bg-white rounded-xl shadow-xl w-full max-w-sm p-6 animate-fade-in"
            dir="rtl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold text-gray-800 mb-2">
              تأكيد حذف الملاحظة
            </h3>
            <p className="text-sm text-gray-600 mb-3">
              هل أنت متأكد من رغبتك في حذف هذه الملاحظة؟ لا يمكن التراجع عن هذا الإجراء.
            </p>
            {noteToDelete.content && (
              <div className="p-3 bg-gray-50 border border-gray-200 rounded-lg text-xs text-gray-700 mb-5 max-h-24 overflow-y-auto whitespace-pre-wrap">
                {noteToDelete.content}
              </div>
            )}
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setNoteToDelete(null)}
                className="px-4 py-2 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 font-medium text-sm transition-colors"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 font-medium text-sm shadow-sm transition-colors"
              >
                تأكيد الحذف
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default CaseNotes;
